import { describe, it, expect, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { createRouter } from '../../src/renderer/router.js';

function fakeView() {
  return { mount: vi.fn(), update: vi.fn(), unmount: vi.fn() };
}

describe('router delle viste', () => {
  it('monta, aggiorna solo la vista attiva e smonta al cambio', () => {
    const { document } = new JSDOM('<main></main>').window;
    const a = fakeView();
    const b = fakeView();
    const onChange = vi.fn();
    const r = createRouter({ el: document.querySelector('main'), views: { a, b }, ctx: { x: 1 }, onChange });
    r.show('a');
    expect(a.mount).toHaveBeenCalledTimes(1);
    expect(a.mount.mock.calls[0][1]).toMatchObject({ x: 1 });
    r.update({ changed: 'perf' });
    expect(a.update).toHaveBeenCalledWith({ changed: 'perf' });
    expect(b.update).not.toHaveBeenCalled();
    r.show('b', { pid: 4 });
    expect(a.unmount).toHaveBeenCalledTimes(1);
    expect(b.mount.mock.calls[0][1]).toMatchObject({ x: 1, params: { pid: 4 } });
    expect(r.current()).toBe('b');
    expect(onChange).toHaveBeenLastCalledWith('b');
  });

  it('vista sconosciuta ignorata; stessa vista non rimontata', () => {
    const { document } = new JSDOM('<main></main>').window;
    const a = fakeView();
    const r = createRouter({ el: document.querySelector('main'), views: { a }, ctx: {} });
    r.show('a');
    r.show('a');
    r.show('nope');
    expect(a.mount).toHaveBeenCalledTimes(1);
    expect(r.current()).toBe('a');
  });

  it('un errore in una vista non blocca le altre', () => {
    const { document } = new JSDOM('<main></main>').window;
    const a = { mount: () => { throw new Error('x'); }, update: () => { throw new Error('y'); }, unmount: () => {} };
    const r = createRouter({ el: document.querySelector('main'), views: { a }, ctx: {} });
    expect(() => r.show('a')).not.toThrow();
    expect(() => r.update({})).not.toThrow();
  });

  it('filters(): i filtri della vista attiva per la ripresa dopo «Sblocca tutto»', () => {
    const { document } = new JSDOM('<main></main>').window;
    const a = { ...fakeView(), getFilters: () => ({ q: 'x' }) };
    const b = fakeView();
    const r = createRouter({ el: document.querySelector('main'), views: { a, b }, ctx: {} });
    expect(r.filters()).toBe(null);
    r.show('a');
    expect(r.filters()).toEqual({ q: 'x' });
    r.show('b');
    expect(r.filters()).toBe(null);
  });

  it('stessa vista con parametri: li passa a setParams senza rimontare', () => {
    const { document } = new JSDOM('<main></main>').window;
    const a = { ...fakeView(), setParams: vi.fn() };
    const r = createRouter({ el: document.querySelector('main'), views: { a }, ctx: {} });
    r.show('a');
    r.show('a', { pid: 3 });
    expect(a.mount).toHaveBeenCalledTimes(1);
    expect(a.setParams).toHaveBeenCalledWith({ pid: 3 });
  });

  it('remount ridisegna la vista attiva con i suoi filtri (cambio di lingua)', () => {
    const { document } = new JSDOM('<main></main>').window;
    const a = { ...fakeView(), getFilters: () => ({ query: 'x' }) };
    const r = createRouter({ el: document.querySelector('main'), views: { a }, ctx: {} });
    r.show('a');
    r.remount();
    expect(a.unmount).toHaveBeenCalledTimes(1);
    expect(a.mount).toHaveBeenCalledTimes(2);
    expect(a.mount.mock.calls[1][1]).toMatchObject({ params: { filters: { query: 'x' } } });
    expect(r.current()).toBe('a');
  });
});
