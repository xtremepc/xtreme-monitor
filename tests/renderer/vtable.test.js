import { describe, it, expect, beforeAll, vi } from 'vitest';
import { setupDom } from './dom-env.js';

let createVTable;
let sortRows;

beforeAll(async () => {
  setupDom({ bodyHeight: 400 });
  ({ createVTable, sortRows } = await import('../../src/renderer/vtable.js'));
});

const ROW_H = 32;
const columns = [
  { key: 'name', label: 'Nome', width: '1fr', sortValue: (r) => r.name.toLowerCase(), cell: (td, r) => { td.textContent = r.name; } },
  { key: 'cpu', label: 'CPU', width: '80px', align: 'right', sortValue: (r) => r.cpu, cell: (td, r) => { td.textContent = `${r.cpu}%`; } },
];
const proc = (pid, extra = {}) => ({ pid, startTime: 1000 + pid, name: `p${String(pid).padStart(3, '0')}`, cpu: 0, ...extra });
const keyOf = (r) => `${r.pid}:${r.startTime}`;

function make(rows, opts = {}) {
  const el = document.createElement('div');
  document.body.append(el);
  let data = rows;
  const onRow = vi.fn();
  const t = createVTable({ el, rowHeight: ROW_H, columns, getRows: () => data, onRow, rowKey: keyOf, label: 'Elenco', ...opts });
  return { el, t, onRow, set: (next) => { data = next; t.refresh(); } };
}

const domRows = (el) => [...el.querySelectorAll('.vt-row:not([hidden])')];
const names = (el) => domRows(el).map((r) => r.querySelector('.vt-cell').textContent);

describe('vtable', () => {
  it('vtable: 350 righe → nel DOM al massimo visibili+20', () => {
    const { el, t } = make(Array.from({ length: 350 }, (_, i) => proc(i + 1)));
    const visible = Math.ceil(400 / ROW_H);
    expect(el.querySelectorAll('.vt-row').length).toBeLessThanOrEqual(visible + 20);
    expect(el.querySelectorAll('.vt-row').length).toBeGreaterThanOrEqual(visible);
    // La griglia dice quante righe ci sono in tutto, anche se ne disegna poche.
    expect(el.querySelector('[role="grid"]').getAttribute('aria-rowcount')).toBe('351');
    expect(el.querySelector('.vt-spacer').style.height).toBe(`${350 * ROW_H}px`);
    t.destroy();
  });

  it('ordinamento per colonna stabile durante gli aggiornamenti (spareggio per pid, poi per chiave)', () => {
    const rows = [proc(5, { cpu: 2 }), proc(3, { cpu: 2 }), proc(9, { cpu: 7 }), proc(1, { cpu: 2 })];
    const { el, t, set } = make(rows, { sort: { key: 'cpu', dir: 'desc' } });
    expect(names(el)).toEqual(['p009', 'p001', 'p003', 'p005']);
    // Stessi valori in ordine diverso: stesso risultato.
    set([...rows].reverse());
    expect(names(el)).toEqual(['p009', 'p001', 'p003', 'p005']);
    // Crescente: lo spareggio per pid resta crescente (non si capovolge).
    t.setSort('cpu', 'asc');
    expect(names(el)).toEqual(['p001', 'p003', 'p005', 'p009']);
    expect(t.getSort()).toEqual({ key: 'cpu', dir: 'asc' });
    // Stesso pid (riutilizzato) → decide la chiave.
    const twins = sortRows([proc(4, { startTime: 9 }), proc(4, { startTime: 2 })], columns[1], 'desc', keyOf);
    expect(twins.map((r) => r.startTime)).toEqual([2, 9]);
    t.destroy();
  });

  it('clic sull\'intestazione: ordina, poi inverte; aria-sort aggiornato', () => {
    const onSort = vi.fn();
    const { el, t } = make([proc(1, { cpu: 1 }), proc(2, { cpu: 9 })], { onSort });
    const btn = el.querySelector('[data-col="cpu"] button');
    btn.click();
    expect(el.querySelector('[data-col="cpu"]').getAttribute('aria-sort')).toBe('descending');
    expect(names(el)).toEqual(['p002', 'p001']);
    btn.click();
    expect(el.querySelector('[data-col="cpu"]').getAttribute('aria-sort')).toBe('ascending');
    expect(onSort).toHaveBeenLastCalledWith({ key: 'cpu', dir: 'asc' });
    t.destroy();
  });

  it('la selezione sopravvive agli aggiornamenti per pid+avvio, non per posizione', () => {
    const { el, t, set } = make([proc(1, { cpu: 1 }), proc(2, { cpu: 5 }), proc(3, { cpu: 3 })], { sort: { key: 'cpu', dir: 'desc' } });
    t.select('3:1003');
    const sel = () => el.querySelector('.vt-row[aria-selected="true"]');
    expect(sel().querySelector('.vt-cell').textContent).toBe('p003');
    // Cambia l'ordine: la selezione segue il processo.
    set([proc(1, { cpu: 1 }), proc(2, { cpu: 0 }), proc(3, { cpu: 9 })]);
    expect(sel().querySelector('.vt-cell').textContent).toBe('p003');
    expect(t.selectedKey()).toBe('3:1003');
    // Stesso pid ma un altro programma (ora di avvio diversa): non è più selezionato.
    set([proc(1), proc(2), proc(3, { startTime: 5555 })]);
    expect(sel()).toBe(null);
    t.destroy();
  });

  it('lo scorrimento resta dov\'era agli aggiornamenti e disegna le righe giuste', () => {
    const rows = Array.from({ length: 350 }, (_, i) => proc(i + 1));
    const { el, t, set } = make(rows, { sort: { key: 'name', dir: 'asc' } });
    const body = el.querySelector('.vt-body');
    body.scrollTop = 100 * ROW_H;
    body.dispatchEvent(new window.Event('scroll'));
    expect(names(el)).toContain('p101');
    set(rows.map((r) => ({ ...r, cpu: r.cpu + 1 })));
    expect(body.scrollTop).toBe(100 * ROW_H);
    expect(names(el)).toContain('p101');
    expect(names(el)).not.toContain('p001');
    t.destroy();
  });

  it('gli aggiornamenti correggono le celle senza ricreare le righe visibili', () => {
    const { el, t, set } = make([proc(1, { cpu: 1 }), proc(2, { cpu: 2 })], { sort: { key: 'name', dir: 'asc' } });
    const before = domRows(el);
    const cell = before[0].querySelectorAll('.vt-cell')[1];
    set([proc(1, { cpu: 4 }), proc(2, { cpu: 2 })]);
    const after = domRows(el);
    expect(after[0]).toBe(before[0]);
    expect(after[1]).toBe(before[1]);
    expect(after[0].querySelectorAll('.vt-cell')[1]).toBe(cell);
    expect(cell.textContent).toBe('4%');
    t.destroy();
  });

  it('tastiera: frecce spostano la selezione, Invio apre il dettaglio', () => {
    const { el, t, onRow } = make([proc(1), proc(2), proc(3)], { sort: { key: 'name', dir: 'asc' } });
    const body = el.querySelector('.vt-body');
    const key = (k) => body.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true }));
    key('ArrowDown');
    expect(t.selectedKey()).toBe('1:1001');
    key('ArrowDown');
    key('ArrowDown');
    key('ArrowDown'); // oltre la fine resta sull'ultima
    expect(t.selectedKey()).toBe('3:1003');
    key('ArrowUp');
    expect(t.selectedKey()).toBe('2:1002');
    const active = el.querySelector('[role="grid"]').getAttribute('aria-activedescendant');
    expect(document.getElementById(active).getAttribute('aria-selected')).toBe('true');
    key('Enter');
    expect(onRow).toHaveBeenCalledWith(expect.objectContaining({ pid: 2 }), 'enter');
    // Clic: seleziona e apre.
    domRows(el)[0].dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    expect(onRow).toHaveBeenLastCalledWith(expect.objectContaining({ pid: 1 }), 'click');
    expect(t.selectedKey()).toBe('1:1001');
    t.destroy();
  });

  it('elenco vuoto: mostra il testo indicato', () => {
    const { el, t } = make([], { empty: () => 'Nessun risultato' });
    expect(el.querySelector('.vt-empty').hidden).toBe(false);
    expect(el.querySelector('.vt-empty').textContent).toBe('Nessun risultato');
    t.destroy();
  });
});
