import { describe, it, expect, beforeAll, vi } from 'vitest';
import { setupDom } from './dom-env.js';

let chart;
let ros = [];
class FakeRO {
  constructor(cb) { this.cb = cb; ros.push(this); }
  observe(el) { this.el = el; }
  disconnect() { this.off = true; }
  fire(width, height) { this.cb([{ target: this.el, contentRect: { width, height } }]); }
}

beforeAll(async () => {
  setupDom();
  globalThis.ResizeObserver = FakeRO;
  chart = await import('../../src/renderer/chart.js');
});

function canvasWithCounter() {
  const c = document.createElement('canvas');
  const calls = { stroke: 0 };
  c.getContext = () => new Proxy({}, { get: (_t, k) => (k === 'stroke' ? () => { calls.stroke++; } : () => {}) });
  c.getBoundingClientRect = vi.fn(() => ({ width: 100, height: 20 }));
  document.body.append(c);
  return { c, calls };
}

let hidden = false;

describe('grafico a linea', () => {
  it('dimensione solo dal ResizeObserver, mai getBoundingClientRect a ogni campione', () => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    ros = [];
    const { c, calls } = canvasWithCounter();
    const ch = chart.createLineChart(c, { points: 10 });
    ch.set([1, 2, 3]);
    expect(calls.stroke).toBe(0); // ancora nessuna misura: niente disegno
    ros[0].fire(100, 20);
    expect(calls.stroke).toBe(1);
    for (let i = 0; i < 5; i++) ch.set([1, 2, 3, i]);
    expect(calls.stroke).toBe(6);
    expect(c.getBoundingClientRect).not.toHaveBeenCalled();
    expect(c.width).toBe(100 * (window.devicePixelRatio || 1));
    ch.destroy();
    expect(ros[0].off).toBe(true);
  });

  it('pagina nascosta: niente disegni; al ritorno un solo disegno con gli ultimi valori', () => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    ros = [];
    const { c, calls } = canvasWithCounter();
    const ch = chart.createLineChart(c, { points: 10 });
    ros[0].fire(100, 20);
    const before = calls.stroke;
    hidden = true;
    ch.set([5, 6]);
    ch.set([5, 6, 7]);
    expect(calls.stroke).toBe(before);
    hidden = false;
    document.dispatchEvent(new window.Event('visibilitychange'));
    expect(calls.stroke).toBe(before + 1);
    ch.destroy();
    // dopo destroy il ritorno alla pagina non disegna più
    hidden = true; ch.set([1]); hidden = false;
    document.dispatchEvent(new window.Event('visibilitychange'));
    expect(calls.stroke).toBe(before + 1);
  });
});
