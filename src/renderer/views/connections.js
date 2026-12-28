// Connessioni: tabella virtuale (programma, indirizzo remoto, host, paese, proprietario, stato, rischio)
// con i filtri «solo internet / anche locali», per programma, per livello e una ricerca.
// Invio o doppio clic su una riga aprono il programma nella vista Processi.
import { createVTable } from '../vtable.js';
import { fmtCount } from '../format.js';
import { h, setText, icon } from '../dom.js';
import { stateKey, tn } from '../texts.js';
import { iconSlot, paintIcon } from '../procicon.js';
import { destLevel } from '../map.js';
import { levelCls, riskInit, riskCell, remoteText, countryInfo, countryInit, countryPaint } from './cells.js';

const SORT_KEYS = ['program', 'remote', 'host', 'country', 'owner', 'state', 'risk'];
const DEFAULT_SORT = { key: 'risk', dir: 'desc' };
const MAX_Q = 100;
const MAX_PROGRAM = 200;

let S = null;

// Stessa chiave del processo principale (risk.js connKey).
export const connKey = (c) => `${c.pid ?? ''}|${c.proto}|${c.localAddr}:${c.localPort}|${c.remoteAddr ?? ''}:${c.remotePort ?? ''}`;
// Livello della riga: lo stesso della mappa (prova sulla connessione, o dubbi sul programma fino a «da controllare»).
const levelOf = (r) => r.lv;
const isInternet = (c) => Boolean(c && c.ip && c.ip.scope === 'public');

function procName(t, p, pid) {
  if (p) return p.displayName || p.name || t('proc.unknown');
  return pid === null || pid === undefined ? t('proc.unknown') : t('proc.pid', { pid });
}

function cleanFilters(f) {
  const out = { q: '', scope: 'internet', minLevel: 0, program: '', sort: { ...DEFAULT_SORT } };
  if (!f || typeof f !== 'object') return out;
  if (typeof f.q === 'string' && f.q.length <= MAX_Q) out.q = f.q;
  if (f.scope === 'internet' || f.scope === 'all') out.scope = f.scope;
  if ([0, 1, 2].includes(f.minLevel)) out.minLevel = f.minLevel;
  if (typeof f.program === 'string' && f.program.length <= MAX_PROGRAM) out.program = f.program;
  if (SORT_KEYS.includes(f.sortKey)) out.sort.key = f.sortKey;
  if (f.sortDir === 'asc' || f.sortDir === 'desc') out.sort.dir = f.sortDir;
  return out;
}

// Righe della tabella: connessione + nome del programma (risolto una volta per aggiornamento).
function buildRows(state, t) {
  const procs = new Map();
  for (const p of Array.isArray(state.procs) ? state.procs : []) if (p) procs.set(p.pid, p);
  return (Array.isArray(state.conns) ? state.conns : []).filter(Boolean).map((c) => {
    const p = procs.get(c.pid) || null;
    return { c, p, pid: c.pid, key: connKey(c), name: procName(t, p, c.pid), lv: destLevel(c, p && p.risk) };
  });
}

// Filtri: ambito, programma (per nome), livello minimo e testo (IP, host, proprietario, programma, paese).
export function filterRows(rows, f, ctx) {
  const needle = String(f.q || '').trim().toLowerCase();
  return rows.filter((r) => {
    if (f.scope !== 'all' && !isInternet(r.c)) return false;
    if (f.program && r.name !== f.program) return false;
    if (f.minLevel && levelOf(r) < f.minLevel) return false;
    if (!needle) return true;
    const ip = r.c.ip || {};
    return [r.c.remoteAddr, ip.host, ip.org, r.name, countryInfo(r.c, ctx).name, ip.countryCode]
      .some((v) => typeof v === 'string' && v.toLowerCase().includes(needle));
  });
}

function columns(ctx) {
  const { t } = ctx;
  const dash = (td, v) => { setText(td, v || '–'); td.classList.toggle('is-muted', !v); };
  return [
    {
      key: 'program', label: t('col.program'), width: 'minmax(120px, 1.1fr)', firstDir: 'asc',
      sortValue: (r) => r.name.toLowerCase(),
      init: (td) => { td.classList.add('pc'); td.append(iconSlot(), h('span', 'pc-name')); },
      cell: (td, r) => {
        paintIcon(td.firstChild, ctx.xm, r.p ? r.p.path : null);
        setText(td.lastChild, r.name);
        const tip = r.p ? (r.p.path || r.p.name || '') : '';
        if (td.title !== tip) td.title = tip;
      },
    },
    {
      key: 'remote', label: t('col.remote'), width: '146px', firstDir: 'asc',
      sortValue: (r) => (r.c.remoteAddr ? `${r.c.remoteAddr}:${String(r.c.remotePort).padStart(5, '0')}` : null),
      init: (td) => td.append(h('span', 'cc-remote')),
      cell: (td, r) => {
        // Senza remoto: «porta 5353 aperta» solo per chi è davvero in ascolto su una porta; il resto «–».
        const listening = r.c.state === 'listen' || (r.c.proto === 'udp' && r.c.localPort > 0);
        const v = r.c.remoteAddr ? remoteText(r.c) : (listening && r.c.localPort > 0 ? t('conns.listen', { port: r.c.localPort }) : '–');
        setText(td.firstChild, v);
        td.classList.toggle('is-muted', !r.c.remoteAddr);
      },
    },
    {
      key: 'host', label: t('col.host'), width: 'minmax(0, 1fr)', hideBelow: 800, firstDir: 'asc',
      sortValue: (r) => (r.c.ip && r.c.ip.host ? r.c.ip.host.toLowerCase() : null),
      cell: (td, r) => { const v = r.c.ip && r.c.ip.host; dash(td, v); if (td.title !== (v || '')) td.title = v || ''; },
    },
    {
      key: 'country', label: t('col.country'), width: '136px', firstDir: 'asc',
      sortValue: (r) => (r.c.ip ? countryInfo(r.c, ctx).name.toLowerCase() : null),
      init: (td) => { td.classList.add('cc'); countryInit(td); },
      cell: (td, r) => countryPaint(td, r.c.ip ? countryInfo(r.c, ctx) : { code: null, name: '–' }),
    },
    {
      key: 'owner', label: t('col.owner'), width: 'minmax(0, 1fr)', firstDir: 'asc',
      sortValue: (r) => (r.c.ip && r.c.ip.org ? r.c.ip.org.toLowerCase() : null),
      cell: (td, r) => { const v = r.c.ip && r.c.ip.org; dash(td, v); if (td.title !== (v || '')) td.title = v || ''; },
    },
    {
      key: 'state', label: t('col.state'), width: '96px', hideBelow: 900, firstDir: 'asc',
      sortValue: (r) => t(stateKey(r.c.state)).toLowerCase(),
      cell: (td, r) => setText(td, t(stateKey(r.c.state))),
    },
    { key: 'risk', label: t('col.risk'), width: '128px', sortValue: (r) => levelOf(r), init: riskInit, cell: (td, r) => riskCell(td, levelOf(r), t) },
  ];
}

function filters() {
  return { q: S.q, scope: S.scope, minLevel: S.minLevel, program: S.program };
}

function refresh(state) {
  S.rows = buildRows(state, S.ctx.t);
  renderPrograms();
  S.table.refresh();
  renderSummary(state);
}

function renderSummary(state) {
  const { t } = S.ctx;
  if (!Array.isArray(state.conns)) { setText(S.sum, t('map.waiting')); return; }
  const rows = S.table.rows();
  // Programmi per nome: le tante copie di Chrome contano come uno, come sulla Panoramica.
  const names = new Set(rows.map((r) => r.name));
  setText(S.sum, [tn(t, 'count.conns', rows.length, fmtCount), tn(t, 'count.procs', names.size, fmtCount)].join(' · '));
}

// Elenco dei programmi nel filtro: quelli con connessioni (nell'ambito scelto). Si ricostruisce solo se cambia.
function renderPrograms() {
  const { t } = S.ctx;
  const names = [...new Set(S.rows.filter((r) => S.scope === 'all' || isInternet(r.c)).map((r) => r.name))]
    .sort((a, b) => a.localeCompare(b, S.ctx.lang));
  // Il programma scelto resta nell'elenco anche se in questo momento non ha connessioni.
  if (S.program && !names.includes(S.program)) names.unshift(S.program);
  const key = JSON.stringify(names);
  if (key === S.programsKey) return;
  S.programsKey = key;
  const sel = S.programSel;
  sel.replaceChildren();
  const all = h('option', null, t('conns.program.all'));
  all.value = '';
  sel.append(all);
  for (const n of names) {
    const o = h('option', null, n);
    o.value = n;
    sel.append(o);
  }
  sel.value = S.program;
}

function setScope(scope) {
  S.scope = scope;
  for (const b of S.scopeBtns) b.setAttribute('aria-pressed', b.dataset.scope === scope ? 'true' : 'false');
  renderPrograms();
  S.table.refresh();
  renderSummary(S.ctx.state());
}

function select(cls, label, options, value, onChange) {
  const wrap = h('label', `select ${cls}-wrap`);
  const sel = h('select', cls);
  sel.setAttribute('aria-label', label);
  for (const [v, text] of options) {
    const o = h('option', null, text);
    o.value = v;
    sel.append(o);
  }
  sel.value = value;
  sel.addEventListener('change', () => onChange(sel.value));
  wrap.append(sel, icon('chevron', 'ico select-ico'));
  return { wrap, sel };
}

function openProcess(r) {
  if (!r || r.pid === null || r.pid === undefined) return;
  const params = { pid: r.pid };
  if (r.p && r.p.startTime !== undefined) params.startTime = r.p.startTime;
  S.ctx.navigate('processes', params);
}

export function mount(el, ctx) {
  const { t } = ctx;
  const init = cleanFilters(ctx.params && ctx.params.filters);
  S = { ctx, rows: [], q: init.q, scope: init.scope, minLevel: init.minLevel, program: init.program, programsKey: '' };
  const root = h('section', 'list-view cv');

  const head = h('header', 'vhead');
  const titles = h('div', 'vhead-titles');
  titles.append(h('h1', 'vhead-title', t('nav.connections')));
  S.sum = h('span', 'vhead-sum');
  titles.append(S.sum);
  const search = h('label', 'search');
  search.append(icon('search'));
  S.search = h('input', 'cv-search');
  S.search.type = 'search';
  S.search.placeholder = t('conns.search');
  S.search.setAttribute('aria-label', t('conns.search'));
  S.search.maxLength = MAX_Q;
  S.search.spellcheck = false;
  S.search.value = S.q;
  S.search.addEventListener('input', () => { S.q = S.search.value; S.table.refresh(); renderSummary(ctx.state()); });
  S.search.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); S.table.focus(); } });
  search.append(S.search);
  head.append(titles, search);

  // Filtri
  const bar = h('div', 'filters');
  const seg = h('div', 'seg cv-scope');
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', t('conns.scope.label'));
  S.scopeBtns = ['internet', 'all'].map((s) => {
    const b = h('button', 'seg-btn', t(`conns.scope.${s}`));
    b.type = 'button';
    b.dataset.scope = s;
    b.addEventListener('click', () => setScope(s));
    seg.append(b);
    return b;
  });
  const prog = select('cv-program', t('conns.program.label'), [['', t('conns.program.all')]], '', (v) => {
    S.program = v;
    S.table.refresh();
    renderSummary(ctx.state());
  });
  S.programSel = prog.sel;
  const lv = select('cv-level', t('conns.level.label'), [['0', t('conns.level.all')], ['1', t('conns.level.warn')], ['2', t('conns.level.bad')]],
    String(S.minLevel), (v) => {
      S.minLevel = Number(v) || 0;
      S.table.refresh();
      renderSummary(ctx.state());
    });
  const hint = h('span', 'filters-hint', t('conns.open.hint'));
  bar.append(seg, prog.wrap, lv.wrap, hint);

  const bodyEl = h('div', 'lv-body');
  const card = h('div', 'lv-card');
  bodyEl.append(card);
  root.append(head, bar, bodyEl);
  el.append(root);

  S.table = createVTable({
    el: card,
    rowHeight: 34,
    columns: columns(ctx),
    label: t('conns.grid'),
    rowKey: (r) => r.key,
    rowClass: (r) => levelCls(levelOf(r)),
    sort: init.sort,
    getRows: () => filterRows(S.rows, filters(), ctx),
    empty: () => (Array.isArray(ctx.state().conns) ? t('conns.empty') : t('map.waiting')),
    onRow: (r, how) => { if (how === 'enter' || how === 'dblclick') openProcess(r); },
  });
  for (const b of S.scopeBtns) b.setAttribute('aria-pressed', b.dataset.scope === S.scope ? 'true' : 'false');
  refresh(ctx.state());
}

export function update(data) {
  if (!S) return;
  if (data.changed === 'conns' || data.changed === 'procs') refresh(data);
}

export function getFilters() {
  if (!S) return null;
  const s = S.table.getSort() || DEFAULT_SORT;
  return { ...filters(), sortKey: s.key, sortDir: s.dir };
}

export function unmount() {
  if (!S) return;
  S.table.destroy();
  S = null;
}
