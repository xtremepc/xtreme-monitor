import { describe, it, expect } from 'vitest';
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
    disksIO: async () => ({ rIO_sec: 7, wIO_sec: 3 }),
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
    expect(s.battery).toEqual({ percent: 80, charging: true, healthPct: 90, cycles: 120 });
    expect(s.uptime).toBe(1234);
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
      manufacturer: 'ACME', model: 'X1', os: 'Windows 11', osVersion: '10.0.22631',
      cpu: 'Intel Core i7', cores: 8, board: 'B550',
      gpusStatic: [{ name: 'RTX 4070', vendor: 'NVIDIA', vramMB: 12288 }, { name: 'iGPU', vendor: null, vramMB: null }],
    });
  });
});
