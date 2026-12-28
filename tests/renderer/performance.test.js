import { describe, it, expect, beforeAll, vi } from 'vitest';
import { setupDom, answer, flush } from './dom-env.js';
import { createI18n } from '../../src/renderer/i18n.js';
import { setFormatLocale } from '../../src/renderer/format.js';
import itDict from '../../src/renderer/locales/it.json';
import enDict from '../../src/renderer/locales/en.json';

const { t } = createI18n({ it: itDict, en: enDict }, 'it');
let perf;
let chart;
let dialogs;

// ResizeObserver finto: conta chi osserva e chi si scollega (i grafici non devono restare appesi).
const observers = new Set();
class FakeRO {
  constructor() { this.n = 0; }
  observe() { this.n++; observers.add(this); }
  disconnect() { observers.delete(this); }
}

beforeAll(async () => {
  setupDom();
  globalThis.ResizeObserver = FakeRO;
  window.ResizeObserver = FakeRO;
  setFormatLocale('it', t);
  perf = await import('../../src/renderer/views/performance.js');
  chart = await import('../../src/renderer/chart.js');
  dialogs = await import('../../src/renderer/views/dialogs.js');
});

const GB = 1024 ** 3;
const sample = (tms, extra = {}) => ({
  t: tms,
  cpu: { load: 20, perCore: [10, 30, 15, 25], speedGHz: 3.2, model: 'CPU X' },
  mem: { total: 16 * GB, used: 12 * GB, available: 6 * GB, swapTotal: 2 * GB, swapUsed: null },
  net: { rxSec: 1000, txSec: 200, ifaces: [{ name: 'Ethernet', rxSec: 1000, txSec: 200 }] },
  disks: [{ mount: 'C:', label: 'NTFS', size: 500 * GB, used: 200 * GB, readSec: null, writeSec: 2048 }],
  diskIO: { readSec: null, writeSec: 2048 },
  battery: null,
  uptime: 3600,
  ...extra,
});
const gpu = (name, extra = {}) => ({ name, vendor: null, loadPct: 12, tempC: 50, memUsed: GB, memTotal: 8 * GB, clockMHz: 1500, fanRpm: null, powerW: null, ...extra });
const snap = (extra = {}) => ({
  source: 'lhm', cpu: { tempC: null, powerW: null, clocksMHz: [] }, gpus: [], temps: [], fans: [], disksHealth: [], missing: [], ...extra,
});

function mountWith(state, extra = {}) {
  const el = document.getElementById('v');
  el.replaceChildren();
  const calls = { unlock: 0, pawnio: 0, open: [] };
  const ctx = {
    t, lang: 'it', platform: 'win32', toast: () => {}, home: 'IT',
    unlock: () => { calls.unlock++; },
    xm: {
      app: { pawnioPage: async () => { calls.pawnio++; return { installed: false, page: 'https://pawnio.eu' }; } },
      openExternal: async (u) => { calls.open.push(u); return true; },
    },
    state: () => state, navigate: () => {}, params: {},
    ...extra,
  };
  perf.mount(el, ctx);
  return { el, calls, ctx };
}

const base = (extra = {}) => ({ perf: sample(1_000_000), perfHistory: [], system: null, sensors: null, elevation: { elevated: false }, ...extra });

describe('Prestazioni', () => {
  it('sensori raggruppati per componente, gruppi vuoti nascosti', () => {
    const sensors = snap({
      temps: [
        { group: 'cpu', label: 'Core 1', c: 51 }, { group: 'cpu', label: 'Core 2', c: 53 },
        { group: 'storage', label: 'Samsung SSD', c: 40 },
        { group: 'boh', label: 'Strano', c: 33 },
      ],
      fans: [{ label: 'CPU', rpm: 900 }],
    });
    const { el } = mountWith(base({ sensors }));
    const groups = [...el.querySelectorAll('.pf-group')].map((g) => g.dataset.group);
    expect(groups).toEqual(['cpu', 'storage', 'other', 'fans']);
    const cpu = el.querySelector('.pf-group[data-group="cpu"]');
    expect(cpu.textContent).toContain('Core 1');
    expect(cpu.textContent).toContain('51 °C');
    expect(el.querySelector('.pf-group[data-group="fans"]').textContent).toContain('900');
    // Senza ventole: il gruppo sparisce (non resta un titolo vuoto)
    perf.update({ ...base(), sensors: snap({ temps: [{ group: 'gpu', label: 'GPU', c: 60 }] }), changed: 'sensors' });
    expect([...el.querySelectorAll('.pf-group')].map((g) => g.dataset.group)).toEqual(['gpu']);
    perf.unmount();
  });

  it('GPU multiple → una scheda ciascuna', () => {
    const sensors = snap({ gpus: [gpu('Intel UHD 770', { tempC: null }), gpu('NVIDIA GeForce RTX 4070')] });
    const { el } = mountWith(base({ sensors }));
    const cards = [...el.querySelectorAll('.pf-gpu')];
    expect(cards).toHaveLength(2);
    expect(cards[0].textContent).toContain('Intel UHD 770');
    expect(cards[1].textContent).toContain('NVIDIA GeForce RTX 4070');
    // Valore mancante → «non disponibile», mai 0
    expect(cards[0].querySelector('[data-k="temp"]').textContent).toBe(t('na'));
    expect(cards[1].querySelector('[data-k="temp"]').textContent).toBe('50 °C');
    // Senza dati dai sensori: le GPU note dal sistema, una scheda ciascuna
    perf.update({ ...base(), sensors: snap(), system: { gpusStatic: [{ name: 'A', vendor: null, vramMB: 4096 }, { name: 'B', vendor: null, vramMB: null }] }, changed: 'system' });
    expect(el.querySelectorAll('.pf-gpu')).toHaveLength(2);
    perf.unmount();
  });

  it('missing mostra il motivo giusto con l\'azione', async () => {
    const sensors = snap({
      missing: [
        { what: 'cpu.temp', why: 'needs_pawnio' },
        { what: 'fans', why: 'needs_admin' },
        { what: 'cpu.power', why: 'needs_pawnio' },
        { what: 'disks.health', why: 'not_exposed' },
        { what: 'gpu', why: 'helper_unavailable' },
      ],
    });
    const { el, calls } = mountWith(base({ sensors }));
    // Una riga per motivo: i valori con lo stesso motivo stanno insieme, con un solo pulsante.
    const rows = Object.fromEntries([...el.querySelectorAll('.pf-miss')].map((r) => [r.dataset.why, r]));
    expect(Object.keys(rows)).toEqual(['needs_pawnio', 'needs_admin', 'not_exposed', 'helper_unavailable']);
    expect(rows.needs_pawnio.textContent).toContain(`${t('what.cpu.temp')}, ${t('what.cpu.power')}`);
    expect(rows.needs_pawnio.querySelectorAll('button')).toHaveLength(1);
    expect(rows.needs_admin.textContent).toContain(t('what.fans'));
    expect(rows.needs_admin.textContent).toContain(t('why.needs_admin'));
    // needs_admin → «Sblocca tutto»
    const unlockBtn = rows.needs_admin.querySelector('button');
    expect(unlockBtn.textContent).toBe(t('unlock.title'));
    unlockBtn.click();
    expect(calls.unlock).toBe(1);
    // needs_pawnio → spiegazione, poi la pagina di PawnIO
    const pBtn = rows.needs_pawnio.querySelector('button');
    expect(pBtn.textContent).toBe(t('perf.pawnio.how'));
    pBtn.click();
    await answer(t('pawnio.open'));
    await flush();
    expect(calls.pawnio).toBe(1);
    expect(calls.open).toEqual(['https://pawnio.eu']);
    // not_exposed e helper_unavailable: solo la spiegazione
    expect(rows.not_exposed.querySelector('button')).toBeNull();
    expect(rows.not_exposed.textContent).toContain(t('what.disks.health'));
    expect(rows.not_exposed.textContent).toContain(t('why.not_exposed'));
    expect(rows.helper_unavailable.querySelector('button')).toBeNull();
    expect(rows.helper_unavailable.textContent).toContain(t('why.helper_unavailable'));
    // Temperatura della CPU nella scheda CPU: «non disponibile» con lo stesso motivo
    expect(el.querySelector('.pf-cpu [data-k="temp"]').textContent).toBe(t('na'));
    expect(el.querySelector('.pf-cpu').textContent).toContain(t('why.needs_pawnio'));
    perf.unmount();
  });

  it('già sbloccato: needs_admin senza pulsante', () => {
    const sensors = snap({ missing: [{ what: 'fans', why: 'needs_admin' }] });
    const { el } = mountWith(base({ sensors, elevation: { elevated: true } }));
    expect(el.querySelector('.pf-miss[data-why="needs_admin"]').textContent).toContain(t('what.fans'));
    expect(el.querySelector('.pf-miss[data-why="needs_admin"] button')).toBeNull();
    perf.unmount();
  });

  it('memoria in uso = totale − disponibile; null → «non disponibile»', () => {
    const { el } = mountWith(base());
    const mem = el.querySelector('.pf-mem');
    expect(mem.querySelector('[data-k="used"]').textContent).toBe('10 GB');
    expect(mem.querySelector('[data-k="swapUsed"]').textContent).toBe(t('na'));
    expect(el.querySelector('.pf-disk [data-k="read"]').textContent).toBe(t('na'));
    expect(el.querySelector('.pf-cpu [data-k="power"]').textContent).toBe(t('na'));
    perf.unmount();
  });

  it('una scheda per ogni core e batteria solo se c\'è', () => {
    const { el } = mountWith(base());
    expect(el.querySelectorAll('.pf-core')).toHaveLength(4);
    expect(el.querySelector('.pf-battery')).toBeNull();
    perf.update({ ...base({ perf: sample(1_001_000, { battery: { percent: 80, charging: true, healthPct: null, cycles: 10 } }) }), changed: 'perf' });
    const bat = el.querySelector('.pf-battery');
    expect(bat).not.toBeNull();
    expect(bat.querySelector('[data-k="health"]').textContent).toBe(t('na'));
    perf.unmount();
  });

  it('unmount scollega tutti i grafici', () => {
    observers.clear();
    const { el } = mountWith(base());
    expect(el.querySelectorAll('canvas').length).toBeGreaterThan(4);
    expect(observers.size).toBeGreaterThan(4);
    perf.unmount();
    expect(observers.size).toBe(0);
  });
});

describe('nomi dei sensori comprensibili', () => {
  it('etichette tecniche → nomi semplici, in italiano e in inglese', () => {
    const en = createI18n({ it: itDict, en: enDict }, 'en').t;
    const cases = [
      ['PMU tdie3', 'Sensore CPU 3', 'CPU sensor 3'],
      ['PMU tdev7', 'Sensore 7', 'Sensor 7'],
      ['gas gauge battery', 'Batteria', 'Battery'],
      ['gas gauge battery #2', 'Batteria 2', 'Battery 2'],
      ['NAND CH0 temp', 'Memoria SSD', 'SSD memory'],
      ['Samsung SSD 990 PRO 1TB Temperature', 'Samsung SSD 990 PRO 1TB', 'Samsung SSD 990 PRO 1TB'],
      ['Pump', 'Pompa', 'Pump'],
      ['System Fan #2', 'Ventola di sistema 2', 'System fan 2'],
      ['GPU Tg0a', 'Sensore GPU 0a', 'GPU sensor 0a'],
      ['Fan 1', 'Ventola 1', 'Fan 1'],
      ['GPU 1', 'GPU 1', 'GPU 1'],
    ];
    for (const [raw, it, enText] of cases) {
      expect(perf.sensorLabel(t, raw), raw).toBe(it);
      expect(perf.sensorLabel(en, raw), raw).toBe(enText);
    }
  });
  it('nella vista: nome semplice, etichetta originale come suggerimento', () => {
    const { el } = mountWith(base({ sensors: snap({ temps: [{ group: 'cpu', label: 'PMU tdie1', c: 50 }], fans: [{ label: 'Pump', rpm: 2000 }] }) }));
    const dts = [...el.querySelectorAll('.pf-group dt')];
    expect(dts.map((d) => d.textContent)).toEqual(['Sensore CPU 1', 'Pompa']);
    expect(dts.map((d) => d.title)).toEqual(['PMU tdie1', 'Pump']);
    perf.unmount();
  });
});

describe('GPU e modello', () => {
  it('memoria unificata (Mac): solo la memoria in uso', () => {
    const { el } = mountWith(base({ sensors: snap({ gpus: [gpu('Apple M6', { memUsed: 1.2 * GB, memTotal: null })] }) }));
    expect(el.querySelector('.pf-gpu [data-k="mem"]').textContent).toBe(t('perf.gpu.memUsed', { used: '1,2 GB' }));
    perf.unmount();
  });
  it('nome commerciale al posto dell\'identificativo; senza, l\'identificativo Mac va nel suggerimento', () => {
    const { el } = mountWith(base({ system: { manufacturer: 'Apple Inc.', model: 'Mac18,1', modelName: 'MacBook Pro (14-inch, M6, 2026)' } }));
    expect(el.querySelector('.vhead-sum').textContent).toBe('Apple Inc. MacBook Pro (14-inch, M6, 2026)');
    expect(el.querySelector('.pf-system [data-k="model"]').textContent).toBe('MacBook Pro (14-inch, M6, 2026)');
    expect(el.querySelector('.pf-system [data-k="model"]').title).toBe('Mac18,1');
    perf.update({ ...base(), system: { manufacturer: 'Apple Inc.', model: 'Mac18,1', modelName: null }, changed: 'system' });
    expect(el.querySelector('.vhead-sum').textContent).toBe('Apple Inc.');
    expect(el.querySelector('.vhead-sum').title).toBe('Mac18,1');
    perf.update({ ...base(), system: { manufacturer: 'Micro-Star', model: 'MS-7E26', modelName: null }, changed: 'system' });
    expect(el.querySelector('.vhead-sum').textContent).toBe('Micro-Star MS-7E26');
    perf.unmount();
  });
});

describe('diskRows', () => {
  it('Mac: niente volumi interni di APFS, nomi comprensibili, nessuna etichetta tecnica', () => {
    const d = (mount, label) => ({ mount, label, size: 1, used: 1, readSec: null, writeSec: null });
    const rows = perf.diskRows([d('/', '/dev/disk3s1s1'), d('/System/Volumes/VM', '/dev/disk3s6'), d('/System/Volumes/Preboot', '/dev/disk3s2'),
      d('/System/Volumes/Data', '/dev/disk3s5'), d('/System/Volumes/Update/mnt1', '/dev/disk3s1'), d('/Volumes/Public', '//admin@10.0.0.5/Public')], 'darwin');
    expect(rows.map((r) => [r.nameKey || r.name, r.label])).toEqual([
      ['perf.disk.mac.system', null], ['perf.disk.mac.data', null], ['Public', null],
    ]);
    // Windows: tutti i volumi, con il nome del file system se diverso dalla lettera
    expect(perf.diskRows([d('C:', 'NTFS'), d('D:', 'D:')], 'win32').map((r) => [r.name, r.label])).toEqual([['C:', 'NTFS'], ['D:', null]]);
  });
});

describe('timeSeries (5 minuti con buchi)', () => {
  it('un valore al secondo; buchi fino a 6 s uniti, oltre spezzati', () => {
    // 1 s di passo fino a 10 s, poi campioni ogni 5 s (finestra nascosta), poi un buco di 30 s
    const pts = [[0, 10], [1000, 20], [6000, 70], [11000, 20], [41000, 50]];
    const s = chart.timeSeries(pts, { end: 41000, spanMs: 42000, stepMs: 1000, maxGapMs: 6000 });
    expect(s).toHaveLength(42);
    expect(s[0]).toBe(10);
    expect(s[1]).toBe(20);
    expect(s[2]).toBe(30); // interpolato tra 1 s e 6 s
    expect(s[6]).toBe(70);
    expect(s[20]).toBeNull(); // buco di 30 s: niente valori inventati
    expect(s[41]).toBe(50);
  });
  it('nessun campione → tutto null', () => {
    expect(chart.timeSeries([], { end: 5000, spanMs: 3000, stepMs: 1000 })).toEqual([null, null, null]);
  });
});

describe('Informazioni e impostazioni', () => {
  const lists = [
    { name: 'ipsum-5', updatedAt: Date.UTC(2026, 11, 28, 12), count: 100, from: 'bundled' },
    { name: 'spamhaus-drop', updatedAt: null, count: 0, from: null },
    { name: 'tor-exit', updatedAt: Date.UTC(2026, 11, 28, 12), count: 10, from: 'download' },
    { name: 'feodo', updatedAt: null, count: 0, from: null },
  ];
  const openAbout = async (extra = {}) => {
    const opened = [];
    const langs = [];
    const xm = {
      lists: { info: async () => lists },
      openExternal: async (u) => { opened.push(u); return true; },
    };
    const p = dialogs.showAbout({ t, lang: 'it', xm }, {
      version: '0.1.0', licenseText: 'LICENZA D\'USO - XTREME MONITOR', fontLicenseText: 'SIL OFL',
      getLanguage: () => null, onLanguage: (v) => langs.push(v), ...extra,
    });
    await flush();
    return { p, opened, langs, dlg: document.querySelector('dialog.dlg-about[open]') };
  };

  it('versione, citazione DB-IP, liste con data e fonte, link al sito', async () => {
    const { dlg, opened } = await openAbout();
    const text = dlg.textContent;
    expect(text).toContain(t('about.version', { version: '0.1.0' }));
    expect(text).toContain('IP Geolocation by DB-IP');
    for (const name of ['Electron', 'systeminformation', 'mmdb-lib', 'LibreHardwareMonitorLib', 'Archivo', 'IPsum', 'Spamhaus DROP', 'Tor', 'Feodo Tracker']) {
      expect(text).toContain(name);
    }
    expect(text).toContain('MPL 2.0');
    expect(text).toContain('CC BY 4.0');
    expect(text).toContain('28/12/2026');
    const links = [...dlg.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toContain('https://db-ip.com');
    expect(links).toContain('https://www.mozilla.org/MPL/2.0/');
    expect(text).toContain('Natural Earth');
    expect(text).toContain(t('about.lic.pd.atlas'));
    expect(links).toContain('https://xtremepc.it/download#xtreme-monitor');
    expect(links.every((u) => u.startsWith('https://'))).toBe(true);
    expect(links.some((u) => /www\.xtremepc/.test(u))).toBe(false);
    dlg.querySelector('a[href="https://db-ip.com"]').click();
    expect(opened).toEqual(['https://db-ip.com']);
    dlg.close();
  });

  it('«Leggi la licenza» mostra LICENZA.txt come testo', async () => {
    const { dlg } = await openAbout();
    const btn = [...dlg.querySelectorAll('button')].find((b) => b.textContent === t('about.license.read'));
    btn.click();
    await flush();
    const lic = document.querySelector('dialog.dlg-license[open]');
    expect(lic.querySelector('pre').textContent).toBe('LICENZA D\'USO - XTREME MONITOR');
    lic.close();
    dlg.close();
  });

  it('lingua: automatica, italiano, inglese', async () => {
    const { dlg, langs } = await openAbout();
    const radios = [...dlg.querySelectorAll('input[name="xm-lang"]')];
    expect(radios.map((r) => r.value)).toEqual(['auto', 'it', 'en']);
    expect(radios[0].checked).toBe(true);
    radios[2].checked = true;
    radios[2].dispatchEvent(new window.Event('change', { bubbles: true }));
    radios[0].checked = true;
    radios[0].dispatchEvent(new window.Event('change', { bubbles: true }));
    expect(langs).toEqual(['en', null]);
    dlg.close();
  });
});

vi.restoreAllMocks();
