// Campioni di prestazioni da systeminformation (PerfSample + diskIO:{ readSec, writeSec } di sistema, byte/s). Ogni valore mancante è null, mai 0 o inventato.
const os = require('node:os');
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const val = (r) => (r.status === 'fulfilled' ? r.value : null);

function sumOrNull(list, key) {
  const nums = list.map((x) => num(x[key]));
  if (nums.length === 0 || nums.some((n) => n === null)) return null;
  return nums.reduce((a, b) => a + b, 0);
}

// Byte/s per disco da disksIO().disks[] (mai le operazioni IO/s). Abbinamento prudente:
// Windows: il nome contiene la lettera del volume ("0 C:"); Mac/Linux: /dev/disk3s1 -> disk3.
// Se non si abbina con certezza: con un solo volume si usa il totale (somma dei dischi), altrimenti null.
function diskKey(name) {
  const n = String(name || '').replace(/^\/dev\//, '');
  const m = n.match(/^(disk\d+|[a-z]+\d*)(?:s\d+|p\d+)*$/i);
  return m ? m[1].toLowerCase() : n.toLowerCase();
}

function matchDiskIO(fsEntry, devices) {
  const mount = String(fsEntry.mount || '');
  const win = /^([A-Za-z]:)/.exec(mount);
  const found = devices.filter((d) => {
    if (win) return new RegExp(`(^|\\s)${win[1]}($|\\s)`, 'i').test(String(d.name || ''));
    return fsEntry.fs && diskKey(fsEntry.fs) === diskKey(d.name) && diskKey(d.name) !== '';
  });
  return found.length === 1 ? found[0] : null;
}

// Somma dei soli valori noti; null se nessuno lo è.
function sumKnown(list, key) {
  const nums = list.map((x) => num(x[key])).filter((n) => n !== null);
  return nums.length ? nums.reduce((a, b) => a + b, 0) : null;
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

function friendlyModel(sys) {
  const v = typeof sys?.version === 'string' ? sys.version.trim() : '';
  if (!v || v === sys.model || !/[A-Za-z]{3}/.test(v) || !/\s/.test(v)) return null;
  if (/default|to be filled|system version|not applicable|not specified|o\.e\.m|^\d/i.test(v)) return null;
  return v;
}

function createPerf({ si, now = Date.now, uptimeFn = () => os.uptime() }) {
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
    // Tempo di accensione da Node (os.uptime): si.time() sul Mac avvia una shell (date, ls) a ogni chiamata,
    // cioè un processo al secondo che comparirebbe nel nostro stesso elenco.
    let up = null;
    try { up = num(uptimeFn()); } catch { up = null; }

    const ifaces = netList.map((n) => ({ name: n.iface, rxSec: num(n.rx_sec), txSec: num(n.tx_sec) }));
    const devices = iov && Array.isArray(iov.disks) ? iov.disks : [];
    const total = devices.length ? { rx: sumOrNull(devices, 'rx_sec'), wx: sumOrNull(devices, 'wx_sec') } : null;
    const ioFor = (d) => {
      const dev = matchDiskIO(d, devices);
      if (dev) return { r: num(dev.rx_sec), w: num(dev.wx_sec) };
      if (fsList.length === 1 && total) return { r: total.rx, w: total.wx };
      return { r: null, w: null };
    };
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
      disks: fsList.map((d) => {
        const io = ioFor(d);
        return { mount: d.mount, label: d.fs || null, size: num(d.size), used: num(d.used), readSec: io.r, writeSec: io.w };
      }),
      // Velocità disco di sistema in byte/s (somma di disksIO().disks[]), null se non disponibile.
      diskIO: { readSec: sumKnown(devices, 'rx_sec'), writeSec: sumKnown(devices, 'wx_sec') },
      battery: mapBattery(val(bat)),
      uptime: up,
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
      // Nome commerciale (Mac: si.system().version = «MacBook Pro (14-inch, M6, 2026)»); sui PC version è spesso
      // un segnaposto del produttore («1.0», «Default string», «To be filled by O.E.M.»): allora null.
      modelName: friendlyModel(sys),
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
