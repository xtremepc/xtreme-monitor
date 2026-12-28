import { describe, it, expect, beforeAll } from 'vitest';
import { JSDOM } from 'jsdom';
import { createI18n } from '../../src/renderer/i18n.js';
import { setFormatLocale } from '../../src/renderer/format.js';
import itDict from '../../src/renderer/locales/it.json';
import enDict from '../../src/renderer/locales/en.json';

let overview;
const { t } = createI18n({ it: itDict, en: enDict }, 'it');

beforeAll(async () => {
  const { window } = new JSDOM('<!doctype html><body><main id="v"></main></body>', { pretendToBeVisual: true });
  globalThis.window = window;
  globalThis.document = window.document;
  globalThis.HTMLElement = window.HTMLElement;
  window.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: () => () => {} });
  setFormatLocale('it', t);
  overview = await import('../../src/renderer/views/overview.js');
});

const ip = (cc, lat, lon) => ({ scope: 'public', countryCode: cc, countryName: cc, lat, lon, asn: null, org: 'Org', host: null, listed: [] });
const conn = (i, cc, pid, level = 0) => ({ proto: 'tcp', family: 4, localAddr: '10.0.0.2', localPort: 5000 + i, remoteAddr: `8.8.8.${i}`, remotePort: 443, state: 'established', pid, ip: ip(cc, 61.9, 96.7), risk: { level, reasons: [] } });

function mountWith(state, extra = {}) {
  const el = document.getElementById('v');
  el.replaceChildren();
  const nav = [];
  const ctx = { t, lang: 'it', xm: {}, platform: 'darwin', toast: () => {}, unlock: () => {}, home: 'IT', state: () => state, navigate: (n) => nav.push(n), ...extra };
  overview.mount(el, ctx);
  return { el, nav };
}

describe('Panoramica', () => {
  it('l\'elenco del paese aperto mantiene fuoco e scorrimento agli aggiornamenti', () => {
    const procs = [{ pid: 7, name: 'a', displayName: 'A', risk: { level: 0, reasons: [] } }];
    const state = { conns: Array.from({ length: 30 }, (_, i) => conn(i + 1, 'RU', 7)), procs, alerts: [], cpuHistory: [] };
    const { el } = mountWith(state);
    el.querySelector('.m-pt[data-code="RU"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    const panel = el.querySelector('.panel');
    expect(panel.hidden).toBe(false);
    expect(document.activeElement.classList.contains('panel-close')).toBe(true);
    panel.scrollTop = 120;
    const next = { ...state, conns: [...state.conns, conn(40, 'RU', 7)], changed: 'conns' };
    overview.update(next);
    expect(el.querySelector('.panel-conns').children.length).toBeGreaterThan(30);
    expect(document.activeElement.classList.contains('panel-close')).toBe(true);
    expect(panel.scrollTop).toBe(120);
    // Esc chiude ancora
    document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(panel.hidden).toBe(true);
    overview.unmount();
  });

  it('pannello del paese: il livello del programma è quello della destinazione (destLevel), come sulla mappa (M2)', () => {
    // Programma «sospetto» per un IP in lista verso un altro paese: verso RU la sua riga resta normale.
    const procs = [
      { pid: 7, name: 'a', displayName: 'A', risk: { level: 2, reasons: [{ code: 'listed_ip', params: {} }] } },
      { pid: 8, name: 'b', displayName: 'B', risk: { level: 1, reasons: [{ code: 'unsigned_internet', params: {} }] } },
    ];
    const state = { conns: [conn(1, 'RU', 7), conn(2, 'RU', 8)], procs, alerts: [], cpuHistory: [] };
    const { el } = mountWith(state);
    el.querySelector('.m-pt[data-code="RU"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    const rows = [...el.querySelectorAll('.panel-proc')];
    const byName = Object.fromEntries(rows.map((r) => [r.querySelector('.pp-name').textContent, r]));
    expect(byName.A.querySelector('.tag')).toBeNull();
    expect(byName.B.querySelector('.tag')).not.toBeNull();
    overview.unmount();
  });

  it('più di 2 avvisi → collegamento «Altri avvisi» alla vista Processi', () => {
    const procs = [1, 2, 3].map((pid) => ({ pid, name: `p${pid}`, displayName: `P${pid}`, risk: { level: 1, reasons: [] } }));
    const alerts = [1, 2, 3].map((pid) => ({ pid, level: 1, reasons: [{ code: 'unsigned_internet', params: {} }] }));
    const { el, nav } = mountWith({ conns: [], procs, alerts, cpuHistory: [] });
    expect(el.querySelectorAll('.alert')).toHaveLength(2);
    const more = el.querySelector('.alerts-more');
    expect(more.textContent).toBe(t('alerts.more', { n: 1 }));
    more.click();
    expect(nav).toEqual(['processes']); // con i parametri: vedi processes.test.js
    overview.unmount();
  });
});
