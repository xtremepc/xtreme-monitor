import { describe, it, expect } from 'vitest';
import { aggregateByCountry, arcPath, project } from '../../src/renderer/map.js';

const COUNTRIES = [
  ['US', 37.09, -95.71], ['DE', 51.17, 10.45], ['RU', 61.52, 105.32], ['HK', 22.4, 114.11],
];

function conn(i, [code, lat, lon], level = 0) {
  return {
    proto: 'tcp', family: 4, localAddr: '192.168.1.10', localPort: 50000 + i,
    remoteAddr: `8.8.${i % 250}.${i % 7}`, remotePort: 443, state: 'established', pid: 100 + (i % 5),
    ip: { scope: 'public', countryCode: code, countryName: code, lat, lon, asn: null, org: null, host: null, listed: [] },
    risk: { level, reasons: [] },
  };
}

describe('aggregateByCountry', () => {
  it('aggregazione: 300 connessioni in 4 paesi → 4 punti, livello = massimo', () => {
    const list = [];
    for (let i = 0; i < 300; i++) list.push(conn(i, COUNTRIES[i % 4], 0));
    list[1].risk.level = 1; // DE
    list[2].risk.level = 2; // RU
    list[6].risk.level = 1; // RU, sotto il 2
    const pts = aggregateByCountry(list);
    expect(pts).toHaveLength(4);
    const by = Object.fromEntries(pts.map((p) => [p.countryCode, p]));
    expect(by.US.count).toBe(75);
    expect(by.US.level).toBe(0);
    expect(by.DE.level).toBe(1);
    expect(by.RU.level).toBe(2);
    expect(by.HK.level).toBe(0);
    expect(by.US.lat).toBe(37.09);
    expect(by.US.lon).toBe(-95.71);
    expect([...by.US.pids].sort()).toEqual([100, 101, 102, 103, 104]);
  });

  it('connessioni locali escluse dalla mappa', () => {
    const local = { ...conn(1, COUNTRIES[0]), remoteAddr: '192.168.1.1', ip: { scope: 'local', countryCode: null, countryName: null, lat: null, lon: null, listed: [] } };
    const loop = { ...conn(2, COUNTRIES[0]), remoteAddr: '127.0.0.1', ip: { scope: 'loopback', countryCode: null, lat: null, lon: null, listed: [] } };
    const listen = { ...conn(3, COUNTRIES[0]), remoteAddr: null, remotePort: null, state: 'listen', ip: null };
    const noGeo = { ...conn(4, COUNTRIES[0]), ip: { scope: 'public', countryCode: null, lat: null, lon: null, listed: [] } };
    const pts = aggregateByCountry([local, loop, listen, noGeo, conn(5, COUNTRIES[1])]);
    expect(pts).toHaveLength(1);
    expect(pts[0].countryCode).toBe('DE');
    expect(pts[0].count).toBe(1);
  });

  it('il motivo proprio del processo (controllo remoto) colora i suoi paesi', () => {
    const c = conn(1, COUNTRIES[3]);
    const procs = [{ pid: c.pid, risk: { level: 1, reasons: [{ code: 'remote_access_active', params: {} }] } }];
    expect(aggregateByCountry([c], procs)[0].level).toBe(1);
  });

  it('processo unsigned_temp → il paese della sua CDN è ocra, non rosso', () => {
    const c = conn(1, ['IE', 53.18, -8.14]);
    const procs = [{ pid: c.pid, risk: { level: 2, reasons: [{ code: 'unsigned_temp_internet', params: { folder: 'temp' } }] } }];
    expect(aggregateByCountry([c], procs)[0].level).toBe(1);
  });

  it('rosso solo dalla prova sulla connessione; public_listener_user_dir non colora le destinazioni', () => {
    const c = conn(1, COUNTRIES[0]);
    const listener = [{ pid: c.pid, risk: { level: 1, reasons: [{ code: 'public_listener_user_dir', params: { port: 80 } }] } }];
    expect(aggregateByCountry([c], listener)[0].level).toBe(0);
    const fake = [{ pid: c.pid, risk: { level: 2, reasons: [{ code: 'fake_system_name', params: {} }] } }];
    expect(aggregateByCountry([{ ...c, risk: { level: 2, reasons: [] } }], fake)[0].level).toBe(2);
    expect(aggregateByCountry([c], fake)[0].level).toBe(1);
  });

  it('un IP in lista colora solo il suo paese, non gli altri del processo', () => {
    const bad = conn(1, COUNTRIES[2], 2);
    const ok = { ...conn(6, COUNTRIES[0]), pid: bad.pid };
    const procs = [{ pid: bad.pid, risk: { level: 2, reasons: [{ code: 'listed_ip', params: {} }] } }];
    const by = Object.fromEntries(aggregateByCountry([bad, ok], procs).map((p) => [p.countryCode, p]));
    expect(by.RU.level).toBe(2);
    expect(by.US.level).toBe(0);
  });

  it('input non valido → nessun punto', () => {
    expect(aggregateByCountry(null)).toEqual([]);
    expect(aggregateByCountry([null, {}])).toEqual([]);
  });
});

describe('arcPath', () => {
  it('arcPath da Milano verso Mosca ha il punto di controllo sopra la retta', () => {
    const milano = project(9.19, 45.46);
    const mosca = project(37.62, 55.76);
    const d = arcPath(milano, mosca);
    const m = d.match(/^M([\d.-]+),([\d.-]+) Q([\d.-]+),([\d.-]+) ([\d.-]+),([\d.-]+)$/);
    expect(m).not.toBeNull();
    const [x0, y0, cx, cy, x1, y1] = m.slice(1).map(Number);
    expect(x0).toBeCloseTo(milano[0], 1);
    expect(y1).toBeCloseTo(mosca[1], 1);
    // y della retta all'ascissa del punto di controllo (in SVG «sopra» = y minore)
    const yLine = y0 + ((cx - x0) / (x1 - x0)) * (y1 - y0);
    expect(cy).toBeLessThan(yLine);
  });

  it('riproduce la curva della bozza (Milano → Mosca)', () => {
    expect(arcPath([525.5, 139.3], [604.5, 110.7])).toBe('M525.5,139.3 Q565.0,101.5 604.5,110.7');
  });

  it('project: proiezione equirettangolare della bozza', () => {
    const [x, y] = project(9.19, 45.4642);
    expect(x).toBeCloseTo(525.5, 1);
    expect(y).toBeCloseTo(139.3, 1);
  });
});

describe('niceMax del grafico', () => {
  it('scala automatica con un minimo, mai oltre 100', async () => {
    const { niceMax } = await import('../../src/renderer/chart.js');
    expect(niceMax([12, 20, 33])).toBe(40);
    expect(niceMax([5, 8])).toBe(40);
    expect(niceMax([70, 95])).toBe(100);
    expect(niceMax([null, 41])).toBe(50);
    expect(niceMax([])).toBe(40);
  });
});

describe('createMapView', () => {
  async function setup() {
    const { JSDOM } = await import('jsdom');
    const { window } = new JSDOM('<svg id="m"></svg>');
    globalThis.document = window.document;
    const { createMapView: create } = await import('../../src/renderer/map.js');
    const svg = window.document.getElementById('m');
    const view = create(svg, { dots: [10, 50, 20, 50], label: (p) => `Programma · ${p.countryCode}`, aria: (p) => p.countryCode });
    view.setHome(project(9.19, 45.46));
    return { svg, view };
  }
  const pt = (code, lat, lon, level = 0, count = 1) => ({ countryCode: code, lat, lon, level, count, pids: [1] });

  it('aggiorna solo ciò che cambia: stessi elementi tra un giro e l\'altro', async () => {
    const { svg, view } = await setup();
    view.update([pt('US', 37, -95), pt('RU', 61, 105, 2)]);
    const before = [...svg.querySelectorAll('.m-pt')];
    const arc = svg.querySelector('.m-arcs path');
    const d = arc.getAttribute('d');
    view.update([pt('US', 37, -95, 0, 5), pt('RU', 61, 105, 2)]);
    const after = [...svg.querySelectorAll('.m-pt')];
    expect(after).toHaveLength(2);
    expect(after.every((g) => before.includes(g))).toBe(true);
    expect(svg.querySelector('.m-arcs path').getAttribute('d')).toBe(d);
    view.update([pt('RU', 61, 105, 2)]);
    expect(svg.querySelectorAll('.m-pt')).toHaveLength(1);
    expect(svg.querySelector('.m-pt.lv-bad')).toBe(before.find((g) => g.dataset.code === 'RU'));
  });

  it('etichette di paesi vicini non si sovrappongono', async () => {
    const { svg, view } = await setup();
    view.update([pt('IE', 53.2, -8.1, 1), pt('GB', 54.1, -2.9, 1), pt('NL', 52.3, 5.5, 1), pt('DE', 51.1, 10.4, 1)]);
    const boxes = [...svg.querySelectorAll('.m-label:not(.m-home-label)')].filter((t) => t.style.display !== 'none').map((t) => {
      const x = Number(t.getAttribute('x'));
      const y = Number(t.getAttribute('y'));
      const w = t.textContent.length * 8.6;
      return t.getAttribute('text-anchor') === 'end' ? [x - w, y - 14, x, y + 4] : [x, y - 14, x + w, y + 4];
    });
    expect(boxes.length).toBeGreaterThan(0);
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const [a, b] = [boxes[i], boxes[j]];
        expect(a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]).toBe(false);
      }
    }
  });
});
