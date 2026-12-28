// Tabella virtuale condivisa da Processi e Connessioni: disegna solo le righe visibili (+ un margine),
// riusa sempre gli stessi elementi e agli aggiornamenti corregge le celle invece di ricrearle.
//
// createVTable({ el, rowHeight, columns, getRows, onRow, rowKey, ... }) → API (vedi in fondo).
//   columns: [{ key, label, width, align, sortable = true, firstDir = 'desc', hideBelow, sortValue(row), init(td), cell(td, row) }]
//     width: traccia della griglia CSS (es. 'minmax(0, 1fr)', '80px');
//     hideBelow: larghezza della tabella (px) sotto la quale la colonna si nasconde (finestra stretta, dettaglio aperto);
//     init(td): costruisce una volta il contenuto fisso della cella; cell(td, row): lo aggiorna (setText & co.).
//   getRows(): righe già filtrate dalla vista; l'ordinamento lo fa la tabella.
//   rowKey(row): chiave stabile (processi: pid+avvio). Serve per la selezione e come ultimo spareggio.
//   onRow(row, how): how = 'click' | 'dblclick' | 'enter'.   onSelect(row|null): selezione cambiata.
//   onSort({ key, dir }): ordinamento scelto dall'utente.   rowClass(row): classi in più della riga.
//   sort: { key, dir } iniziale.   label: nome accessibile.   empty(): testo con l'elenco vuoto.
//
// Ordinamento stabile: colonna scelta, poi pid crescente, poi chiave (gli spareggi non si capovolgono).
// La selezione segue la chiave, non la posizione; lo scorrimento resta dov'era agli aggiornamenti.
import { h, setText, setStyle } from './dom.js';

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
let uid = 0;

function compareValues(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return collator.compare(String(a), String(b));
}

const isNone = (v) => v === null || v === undefined || v === '' || (typeof v === 'number' && !Number.isFinite(v));

// Ordina una copia. I valori mancanti vanno sempre in fondo, in entrambi i versi.
export function sortRows(rows, col, dir, rowKey, rowPid = (r) => r.pid) {
  const sign = dir === 'asc' ? 1 : -1;
  const value = col && typeof col.sortValue === 'function' ? col.sortValue : () => null;
  const items = rows.map((row) => ({ row, v: value(row), pid: rowPid(row), key: String(rowKey(row)) }));
  items.sort((x, y) => {
    const nx = isNone(x.v);
    const ny = isNone(y.v);
    if (nx !== ny) return nx ? 1 : -1;
    if (!nx) {
      const c = compareValues(x.v, y.v);
      if (c !== 0) return c * sign;
    }
    const px = Number.isFinite(x.pid) ? x.pid : Infinity;
    const py = Number.isFinite(y.pid) ? y.pid : Infinity;
    if (px !== py) return px < py ? -1 : 1;
    return x.key < y.key ? -1 : x.key > y.key ? 1 : 0;
  });
  return items.map((i) => i.row);
}

export function createVTable({
  el, rowHeight = 34, columns, getRows, onRow = () => {}, onSelect = () => {}, onSort = () => {},
  rowKey, rowPid = (r) => r.pid, rowClass = () => '', sort = null, label = '', empty = () => '', buffer = 10,
}) {
  const id = `vt${++uid}`;
  const byKey = new Map(columns.map((c) => [c.key, c]));
  let sortState = sort && byKey.has(sort.key) ? { key: sort.key, dir: sort.dir === 'asc' ? 'asc' : 'desc' } : null;
  let sorted = [];
  let index = new Map(); // chiave → posizione in sorted
  let selected = null;
  let pool = [];
  let poolSize = 0;
  let shown = columns.map(() => true); // colonne visibili con la larghezza attuale

  // ---- Struttura ----
  const grid = h('div', 'vt');
  grid.setAttribute('role', 'grid');
  grid.setAttribute('aria-label', label);
  grid.setAttribute('aria-colcount', String(columns.length));
  grid.tabIndex = 0;
  grid.style.setProperty('--vt-row', `${rowHeight}px`);

  const head = h('div', 'vt-head');
  head.setAttribute('role', 'rowgroup');
  const hrow = h('div', 'vt-hrow');
  hrow.setAttribute('role', 'row');
  hrow.setAttribute('aria-rowindex', '1');
  const headers = new Map();
  for (const col of columns) {
    const th = h('div', `vt-hcell${col.align === 'right' ? ' vt-right' : ''}`);
    th.setAttribute('role', 'columnheader');
    th.dataset.col = col.key;
    if (col.sortable !== false) {
      // Pulsante vero: si raggiunge con Tab e si attiva con Invio o Spazio (le frecce restano alle righe).
      const b = h('button', 'vt-sort');
      b.type = 'button';
      b.append(h('span', 'vt-sort-label', col.label), h('span', 'vt-arrow'));
      b.addEventListener('click', () => {
        const dir = sortState && sortState.key === col.key
          ? (sortState.dir === 'asc' ? 'desc' : 'asc')
          : (col.firstDir === 'asc' ? 'asc' : 'desc');
        setSort(col.key, dir);
        onSort({ ...sortState });
      });
      th.append(b);
    } else {
      th.append(h('span', 'vt-sort-label', col.label));
    }
    headers.set(col.key, th);
    hrow.append(th);
  }
  head.append(hrow);

  const body = h('div', 'vt-body');
  body.setAttribute('role', 'rowgroup');
  const spacer = h('div', 'vt-spacer');
  const emptyEl = h('p', 'vt-empty');
  emptyEl.hidden = true;
  body.append(spacer, emptyEl);
  grid.append(head, body);
  el.append(grid);

  function paintHeaders() {
    for (const [key, th] of headers) {
      if (sortState && sortState.key === key) th.setAttribute('aria-sort', sortState.dir === 'asc' ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
      th.classList.toggle('is-sorted', Boolean(sortState && sortState.key === key));
    }
  }

  // ---- Righe ----
  function makeRow(slot) {
    const row = h('div', 'vt-row');
    row.setAttribute('role', 'row');
    row.id = `${id}-r${slot}`;
    row.dataset.slot = String(slot);
    const cells = columns.map((col) => {
      const td = h('div', `vt-cell${col.align === 'right' ? ' vt-right' : ''}`);
      td.setAttribute('role', 'gridcell');
      if (typeof col.init === 'function') col.init(td);
      row.append(td);
      return td;
    });
    cells.forEach((td, c) => { td.hidden = !shown[c]; });
    row.hidden = true;
    spacer.append(row);
    return { el: row, cells, index: -1, key: null, cls: '' };
  }

  // Colonne visibili secondo la larghezza (0 = sconosciuta, per esempio nei test: tutte visibili).
  function applyLayout() {
    const w = grid.clientWidth || 0;
    const next = columns.map((c) => !(c.hideBelow && w > 0 && w < c.hideBelow));
    const tracks = columns.filter((_, c) => next[c]).map((c) => c.width || 'minmax(0, 1fr)').join(' ');
    grid.style.setProperty('--vt-cols', tracks);
    if (next.every((v, c) => v === shown[c])) return false;
    shown = next;
    for (const col of columns) headers.get(col.key).hidden = !shown[columns.indexOf(col)];
    for (const s of pool) s.cells.forEach((td, c) => { td.hidden = !shown[c]; });
    return true;
  }

  const viewport = () => body.clientHeight || 480;

  function ensurePool() {
    const size = Math.ceil(viewport() / rowHeight) + 1 + buffer;
    if (size === poolSize) return;
    // Nuova dimensione (finestra ridimensionata): stessi elementi dove possibile, tutte le righe riassegnate.
    while (pool.length < size) pool.push(makeRow(pool.length));
    while (pool.length > size) pool.pop().el.remove();
    for (const s of pool) s.index = -1;
    poolSize = size;
  }

  function paintSlot(s, i) {
    const row = sorted[i];
    const key = String(rowKey(row));
    if (s.index !== i) {
      s.index = i;
      setStyle(s.el, 'transform', `translateY(${i * rowHeight}px)`);
      s.el.setAttribute('aria-rowindex', String(i + 2));
    }
    s.key = key;
    s.el.hidden = false;
    const cls = `vt-row ${rowClass(row) || ''}`.trim();
    if (s.cls !== cls) { s.el.className = cls; s.cls = cls; }
    const sel = key === selected;
    if ((s.el.getAttribute('aria-selected') === 'true') !== sel) s.el.setAttribute('aria-selected', sel ? 'true' : 'false');
    for (let c = 0; c < columns.length; c++) if (shown[c]) columns[c].cell(s.cells[c], row);
  }

  function render() {
    const n = sorted.length;
    setStyle(spacer, 'height', `${n * rowHeight}px`);
    grid.setAttribute('aria-rowcount', String(n + 1));
    emptyEl.hidden = n > 0;
    if (!n) setText(emptyEl, empty());
    ensurePool();
    const first = Math.max(0, Math.floor(body.scrollTop / rowHeight) - Math.floor(buffer / 2));
    const last = Math.min(n, first + poolSize);
    // Riga i → elemento i % poolSize: scorrendo di una riga si ridisegna solo quella che entra.
    const used = new Set();
    for (let i = first; i < last; i++) {
      const s = pool[i % poolSize];
      used.add(s);
      paintSlot(s, i);
    }
    for (const s of pool) {
      if (!used.has(s) && !s.el.hidden) { s.el.hidden = true; s.index = -1; s.key = null; }
    }
    const active = selected !== null ? pool.find((s) => s.key === selected && !s.el.hidden) : null;
    if (active) grid.setAttribute('aria-activedescendant', active.el.id);
    else grid.removeAttribute('aria-activedescendant');
  }

  function refresh() {
    const rows = getRows() || [];
    sorted = sortState ? sortRows(rows, byKey.get(sortState.key), sortState.dir, rowKey, rowPid) : [...rows];
    index = new Map(sorted.map((r, i) => [String(rowKey(r)), i]));
    render();
  }

  function scrollToIndex(i) {
    const top = i * rowHeight;
    const vh = viewport();
    if (top < body.scrollTop) body.scrollTop = top;
    else if (top + rowHeight > body.scrollTop + vh) body.scrollTop = top + rowHeight - vh;
  }

  function select(key, { scroll = true, notify = false } = {}) {
    selected = key === null || key === undefined ? null : String(key);
    const i = selected !== null ? index.get(selected) : undefined;
    if (scroll && i !== undefined) scrollToIndex(i);
    render();
    if (notify) onSelect(i !== undefined ? sorted[i] : null);
  }

  function setSort(key, dir) {
    if (!byKey.has(key)) return;
    sortState = { key, dir: dir === 'asc' ? 'asc' : 'desc' };
    paintHeaders();
    refresh();
  }

  // ---- Eventi ----
  function rowFromEvent(e) {
    const r = e.target.closest && e.target.closest('.vt-row');
    if (!r) return null;
    const s = pool[Number(r.dataset.slot)];
    return s && s.index >= 0 ? sorted[s.index] : null;
  }

  body.addEventListener('scroll', render, { passive: true });
  body.addEventListener('click', (e) => {
    const row = rowFromEvent(e);
    if (!row) return;
    select(rowKey(row), { scroll: false, notify: true });
    onRow(row, 'click');
  });
  body.addEventListener('dblclick', (e) => {
    const row = rowFromEvent(e);
    if (row) onRow(row, 'dblclick');
  });
  grid.addEventListener('keydown', (e) => {
    if (e.target.closest && e.target.closest('button, input, select')) return;
    const n = sorted.length;
    if (!n) return;
    const cur = selected !== null && index.has(selected) ? index.get(selected) : -1;
    const page = Math.max(1, Math.floor(viewport() / rowHeight) - 1);
    let next = null;
    switch (e.key) {
      case 'ArrowDown': next = cur < 0 ? 0 : Math.min(n - 1, cur + 1); break;
      case 'ArrowUp': next = cur < 0 ? 0 : Math.max(0, cur - 1); break;
      case 'PageDown': next = Math.min(n - 1, Math.max(0, cur) + page); break;
      case 'PageUp': next = Math.max(0, cur - page); break;
      case 'Home': next = 0; break;
      case 'End': next = n - 1; break;
      case 'Enter':
        if (cur >= 0) { e.preventDefault(); onRow(sorted[cur], 'enter'); }
        return;
      default: return;
    }
    e.preventDefault();
    select(rowKey(sorted[next]), { notify: true });
  });

  let ro = null;
  if (typeof ResizeObserver === 'function') {
    // Larghezza: colonne facoltative (render riempie le celle appena mostrate); altezza: righe nel DOM.
    ro = new ResizeObserver(() => { applyLayout(); render(); });
    ro.observe(grid);
  }

  applyLayout();
  paintHeaders();
  refresh();

  return {
    el: grid,
    refresh,
    setSort,
    getSort: () => (sortState ? { ...sortState } : null),
    select,
    selectedKey: () => selected,
    selectedRow: () => (selected !== null && index.has(selected) ? sorted[index.get(selected)] : null),
    rows: () => sorted,
    focus: () => grid.focus(),
    destroy() {
      if (ro) ro.disconnect();
      grid.remove();
      pool = [];
    },
  };
}
