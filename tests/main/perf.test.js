import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createPerf } = require('../../src/main/perf.js');

function fakeSi(over = {}) {
  return {
    currentLoad: async () => ({ currentLoad: 42.5, cpus: [{ load: 10 }, { load: 75 }] }),
    cpuCurrentSpeed: async () => ({ avg: 3.2 }),
    mem: async () => ({ total: 1000, used: 600, available: 400, swaptotal: 200, swapused: 50 }),
    networkStats: async () => [
      { iface: 'eth0', rx_sec: 100, tx_sec: 10 },
      { iface: 'wlan0', rx_sec: 50, tx_sec: 5 },
    ],
    fsSize: async () => [{ mount: 'C:', fs: 'C:', size: 500, used: 200 }],
    disksIO: async () => ({ rIO_sec: 7, wIO_sec: 3, disks: [{ name: '0 C:', rIO_sec: 7, wIO_sec: 3, rx_sec: 4096, wx_sec: 2048 }] }),
    battery: async () => ({ hasBattery: true, percent: 80, isCharging: true, maxCapacity: 90, designedCapacity: 100, cycleCount: 120 }),
    time: () => ({ uptime: 1234 }),
    ...over,
  };
}

describe('perf.sample', () => {
  it('campione completo da si', async () => {
    const perf = createPerf({ si: fakeSi(), now: () => 99 });
    const s = await perf.sample();
    expect(s.t).toBe(99);
    expect(s.cpu.load).toBe(42.5);
    expect(s.cpu.perCore).toEqual([10, 75]);
    expect(s.cpu.speedGHz).toBe(3.2);
    expect(s.mem).toEqual({ total: 1000, used: 600, available: 400, swapTotal: 200, swapUsed: 50 });
    expect(s.net.rxSec).toBe(150);
    expect(s.net.txSec).toBe(15);
    expect(s.net.ifaces).toEqual([
      { name: 'eth0', rxSec: 100, txSec: 10 },
      { name: 'wlan0', rxSec: 50, txSec: 5 },
    ]);
    expect(s.disks[0]).toMatchObject({ mount: 'C:', size: 500, used: 200 });
    expect(s.disks[0].readSec).toBe(4096);
    expect(s.disks[0].writeSec).toBe(2048);
    expect(s.battery).toEqual({ percent: 80, charging: true, healthPct: 90, cycles: 120 });
    expect(typeof s.uptime).toBe('number');
  });

  it('tempo di accensione da os.uptime, mai da si.time (che sul Mac avvia una shell)', async () => {
    const time = vi.fn(() => ({ uptime: 1 }));
    const perf = createPerf({ si: fakeSi({ time }), uptimeFn: () => 1234 });
    expect((await perf.sample()).uptime).toBe(1234);
    expect(time).not.toHaveBeenCalled();
    const bad = createPerf({ si: fakeSi(), uptimeFn: () => { throw new Error('x'); } });
    expect((await bad.sample()).uptime).toBeNull();
  });

  it('valori mancanti di si → null, non 0', async () => {
    const perf = createPerf({
      si: fakeSi({
        battery: async () => ({ hasBattery: false }),
        cpuCurrentSpeed: async () => ({}),
        networkStats: async () => [{ iface: 'eth0', rx_sec: null, tx_sec: null }],
      }),
    });
    const s = await perf.sample();
    expect(s.battery).toBeNull();
    expect(s.cpu.speedGHz).toBeNull();
    expect(s.net.rxSec).toBeNull();
    expect(s.net.ifaces[0].rxSec).toBeNull();
  });

  it('batteria senza salute né cicli → null su quei campi', async () => {
    const perf = createPerf({ si: fakeSi({ battery: async () => ({ hasBattery: true, percent: 50, isCharging: false }) }) });
    const s = await perf.sample();
    expect(s.battery).toEqual({ percent: 50, charging: false, healthPct: null, cycles: null });
  });

  it('una funzione di si che rifiuta non fa fallire il campione', async () => {
    const perf = createPerf({
      si: fakeSi({
        mem: async () => { throw new Error('boom'); },
        currentLoad: async () => { throw new Error('boom'); },
      }),
    });
    const s = await perf.sample();
    expect(s.mem).toBeNull();
    expect(s.cpu.load).toBeNull();
    expect(s.cpu.perCore).toEqual([]);
    expect(s.net.rxSec).toBe(150);
  });
});

describe('perf.sample dischi', () => {
  const io = { rIO_sec: 99, wIO_sec: 99, disks: [
    { name: '0 C:', rx_sec: 1000, wx_sec: 100 },
    { name: '1 D:', rx_sec: 2000, wx_sec: 200 },
  ] };
  it('due volumi: byte/s per volume abbinato, mai operazioni IO', async () => {
    const perf = createPerf({ si: fakeSi({
      fsSize: async () => [{ mount: 'C:', fs: 'C:', size: 1, used: 1 }, { mount: 'D:', fs: 'D:', size: 1, used: 1 }],
      disksIO: async () => io,
    }) });
    const s = await perf.sample();
    expect(s.disks.map((d) => [d.readSec, d.writeSec])).toEqual([[1000, 100], [2000, 200]]);
  });
  it('due volumi non abbinabili → null', async () => {
    const perf = createPerf({ si: fakeSi({
      fsSize: async () => [{ mount: '/a', fs: '/dev/disk3s1', size: 1, used: 1 }, { mount: '/b', fs: '/dev/disk4s1', size: 1, used: 1 }],
      disksIO: async () => io,
    }) });
    const s = await perf.sample();
    expect(s.disks.every((d) => d.readSec === null && d.writeSec === null)).toBe(true);
  });
  it('mac: /dev/disk0s2 abbinato a disk0', async () => {
    const perf = createPerf({ si: fakeSi({
      fsSize: async () => [{ mount: '/', fs: '/dev/disk0s2', size: 1, used: 1 }, { mount: '/x', fs: '/dev/disk9s1', size: 1, used: 1 }],
      disksIO: async () => ({ disks: [{ name: 'disk0', rx_sec: 5, wx_sec: 6 }, { name: 'disk1', rx_sec: 7, wx_sec: 8 }] }),
    }) });
    const s = await perf.sample();
    expect([s.disks[0].readSec, s.disks[0].writeSec, s.disks[1].readSec]).toEqual([5, 6, null]);
  });
  it('un solo volume non abbinabile → totale in byte/s', async () => {
    const perf = createPerf({ si: fakeSi({
      fsSize: async () => [{ mount: '/', fs: '/dev/disk3s1s1', size: 1, used: 1 }],
      disksIO: async () => ({ disks: [{ name: 'disk0', rx_sec: 5, wx_sec: 6 }, { name: 'disk1', rx_sec: 7, wx_sec: 8 }] }),
    }) });
    const s = await perf.sample();
    expect([s.disks[0].readSec, s.disks[0].writeSec]).toEqual([12, 14]);
  });
});

describe('perf.sample diskIO', () => {
  it('totale di sistema in byte/s sommando i dischi', async () => {
    const perf = createPerf({ si: fakeSi({ disksIO: async () => ({ disks: [
      { name: 'a', rx_sec: 10, wx_sec: null }, { name: 'b', rx_sec: 5, wx_sec: null },
    ] }) }) });
    const s = await perf.sample();
    expect(s.diskIO).toEqual({ readSec: 15, writeSec: null });
  });
  it('disksIO che rifiuta → null', async () => {
    const perf = createPerf({ si: fakeSi({ disksIO: async () => { throw new Error('x'); } }) });
    const s = await perf.sample();
    expect(s.diskIO).toEqual({ readSec: null, writeSec: null });
  });
});

describe('perf.static', () => {
  it('mappa le informazioni statiche', async () => {
    const perf = createPerf({
      si: fakeSi({
        system: async () => ({ manufacturer: 'ACME', model: 'X1' }),
        osInfo: async () => ({ distro: 'Windows 11', release: '10.0.22631' }),
        cpu: async () => ({ manufacturer: 'Intel', brand: 'Core i7', cores: 8 }),
        baseboard: async () => ({ model: 'B550' }),
        graphics: async () => ({ controllers: [{ model: 'RTX 4070', vendor: 'NVIDIA', vram: 12288 }, { model: 'iGPU' }] }),
      }),
    });
    const st = await perf.static();
    expect(st).toEqual({
      manufacturer: 'ACME', model: 'X1', modelName: null, os: 'Windows 11', osVersion: '10.0.22631',
      cpu: 'Intel Core i7', cores: 8, board: 'B550',
      gpusStatic: [{ name: 'RTX 4070', vendor: 'NVIDIA', vramMB: 12288 }, { name: 'iGPU', vendor: null, vramMB: null }],
    });
  });

  it('nome commerciale del modello quando c\'è (Mac: «MacBook Pro (14-inch, M6, 2026)» invece di «Mac18,1»)', async () => {
    const mk = (system) => createPerf({ si: fakeSi({ system: async () => system, osInfo: async () => ({}), cpu: async () => ({}), baseboard: async () => ({}), graphics: async () => ({}) }) });
    expect((await mk({ manufacturer: 'Apple Inc.', model: 'Mac18,1', version: 'MacBook Pro (14-inch, M6, 2026)' }).static()).modelName)
      .toBe('MacBook Pro (14-inch, M6, 2026)');
    for (const version of ['1.0', 'Default string', 'To be filled by O.E.M.', 'System Version', '', undefined, 'X1']) {
      expect((await mk({ manufacturer: 'ACME', model: 'X1', version }).static()).modelName, String(version)).toBeNull();
    }
  });
});
