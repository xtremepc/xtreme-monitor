// Campioni di prestazioni da systeminformation. Ogni valore mancante è null, mai 0 o inventato.
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const val = (r) => (r.status === 'fulfilled' ? r.value : null);

function sumOrNull(list, key) {
  const nums = list.map((x) => num(x[key]));
  if (nums.length === 0 || nums.some((n) => n === null)) return null;
  return nums.reduce((a, b) => a + b, 0);
}

function mapBattery(b) {
  if (!b || !b.hasBattery) return null;
  const max = num(b.maxCapacity);
  const design = num(b.designedCapacity);
  return {
    percent: num(b.percent),
    charging: typeof b.isCharging === 'boolean' ? b.isCharging : null,
    healthPct: max !== null && design ? Math.round((max / design) * 100) : null,
    cycles: num(b.cycleCount),
  };
}

function createPerf({ si, now = Date.now }) {
  let cpuModel = null;

  async function sample() {
    const [load, speed, mem, net, fs, io, bat] = await Promise.allSettled([
      si.currentLoad(),
      si.cpuCurrentSpeed(),
      si.mem(),
      si.networkStats('*'),
      si.fsSize(),
      si.disksIO(),
      si.battery(),
    ]);
    const l = val(load);
    const m = val(mem);
    const netList = Array.isArray(val(net)) ? val(net) : [];
    const fsList = Array.isArray(val(fs)) ? val(fs) : [];
    const iov = val(io);
    let t = null;
    try { t = si.time(); } catch { t = null; }

    const ifaces = netList.map((n) => ({ name: n.iface, rxSec: num(n.rx_sec), txSec: num(n.tx_sec) }));
    // disksIO è un totale di sistema: si attribuisce al disco solo se ce n'è uno solo.
    const single = fsList.length === 1 && iov;
    return {
      t: now(),
      cpu: {
        load: l ? num(l.currentLoad) : null,
        perCore: l && Array.isArray(l.cpus) ? l.cpus.map((c) => num(c.load)) : [],
        speedGHz: val(speed) ? num(val(speed).avg) : null,
        model: cpuModel,
      },
      mem: m
        ? { total: num(m.total), used: num(m.used), available: num(m.available), swapTotal: num(m.swaptotal), swapUsed: num(m.swapused) }
        : null,
      net: { rxSec: sumOrNull(ifaces, 'rxSec'), txSec: sumOrNull(ifaces, 'txSec'), ifaces },
      disks: fsList.map((d) => ({
        mount: d.mount,
        label: d.fs || null,
        size: num(d.size),
        used: num(d.used),
        readSec: single ? num(iov.rIO_sec) : null,
        writeSec: single ? num(iov.wIO_sec) : null,
      })),
      battery: mapBattery(val(bat)),
      uptime: t ? num(t.uptime) : null,
    };
  }

  async function staticInfo() {
    const [sys, os, cpu, board, gfx] = (await Promise.allSettled([
      si.system(), si.osInfo(), si.cpu(), si.baseboard(), si.graphics(),
    ])).map(val);
    const cpuName = cpu ? [cpu.manufacturer, cpu.brand].filter(Boolean).join(' ') || null : null;
    if (cpuName) cpuModel = cpuName;
    return {
      manufacturer: sys?.manufacturer || null,
      model: sys?.model || null,
      os: os?.distro || null,
      osVersion: os?.release || null,
      cpu: cpuName,
      cores: cpu ? num(cpu.cores) : null,
      board: board?.model || null,
      gpusStatic: (gfx?.controllers || []).map((g) => ({
        name: g.model || null, vendor: g.vendor || null, vramMB: num(g.vram),
      })),
    };
  }

  return { sample, static: staticInfo };
}

module.exports = { createPerf };
