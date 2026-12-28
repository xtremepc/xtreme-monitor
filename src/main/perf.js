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

// Cadenze per fonte (sul Mac ogni lettura di systeminformation avvia sysctl, vm_stat, ioreg, df...):
// CPU, disco e rete a ogni campione (1 s); memoria ogni 2 s; spazio dei dischi e batteria ogni 60 s;
// la batteria mai più dopo un hasBattery false. A finestra nascosta: solo CPU (da os.cpus, nessun processo)
// e memoria ogni 5 s. Tra un aggiornamento e l'altro si riusa l'ultimo valore letto; mai letto = null.
const CADENCE = { mem: 2000, memHidden: 5000, fs: 60000, battery: 60000 };
const SLACK_MS = 100; // i timer possono scattare qualche ms prima: non si salta un giro per questo

// Schede escluse dai totali (lo stesso traffico passerebbe due volte): loopback e tunnel virtuali.
const NOT_IN_TOTAL = /^(lo\d*|loopback.*|utun\d*|tun\d*|tap\d*|ipsec\d*|ppp\d*|bridge\d*|awdl\d*|llw\d*)$/i;
const countsInTotal = (name) => !NOT_IN_TOTAL.test(String(name || '').trim());

// Carico CPU tra due letture di os.cpus(): percentuale totale e per core (null se non calcolabile).
function cpuTimes(c) {
  const t = (c && c.times) || {};
  const busy = ['user', 'nice', 'sys', 'irq'].reduce((a, k) => a + (num(t[k]) ?? 0), 0);
  return { busy, total: busy + (num(t.idle) ?? 0) };
}
function loadBetween(prev, cur) {
  if (!Array.isArray(prev) || !Array.isArray(cur) || prev.length !== cur.length || !cur.length) return null;
  let busy = 0;
  let total = 0;
  const perCore = cur.map((c, i) => {
    const a = cpuTimes(prev[i]);
    const b = cpuTimes(c);
    busy += b.busy - a.busy;
    total += b.total - a.total;
    return b.total - a.total > 0 ? ((b.busy - a.busy) / (b.total - a.total)) * 100 : null;
  });
  return total > 0 ? { load: (busy / total) * 100, perCore } : null;
}

function createPerf({ si, now = Date.now, uptimeFn = () => os.uptime(), cpusFn = () => os.cpus() }) {
  let cpuModel = null;
  let hidden = false;
  let lastCpus = null; // ultima lettura di os.cpus (solo a finestra nascosta)
  // Ultimi valori letti (null = mai letti) e istante dell'ultima richiesta per le fonti lente.
  const last = { load: null, speed: null, mem: null, net: null, fs: null, io: null, bat: null };
  const at = { mem: null, fs: null, bat: null };
  let noBattery = false;

  const due = (key, every, t) => at[key] === null || t - at[key] >= every - SLACK_MS;
  const readCpus = () => { try { return cpusFn(); } catch { return null; } };

  // Legge con si; una chiamata che fallisce lascia il valore precedente.
  async function fetchInto(jobs) {
    const res = await Promise.allSettled(jobs.map(([, fn]) => Promise.resolve().then(fn)));
    jobs.forEach(([k], i) => {
      const v = val(res[i]);
      if (v !== null && v !== undefined) last[k] = v;
    });
  }

  // Finestra nascosta o ridotta a icona (dallo scheduler, vedi main.js).
  function setHidden(value) {
    const h = Boolean(value);
    if (h === hidden) return;
    hidden = h;
    lastCpus = hidden ? readCpus() : null; // base per il primo carico calcolato a finestra nascosta
  }

  async function sample() {
    const t = now();
    const jobs = [];
    if (hidden) {
      const cur = readCpus();
      const l = loadBetween(lastCpus, cur);
      if (cur) lastCpus = cur;
      if (l) last.load = { currentLoad: l.load, cpus: l.perCore.map((x) => ({ load: x })) };
      if (due('mem', CADENCE.memHidden, t)) { at.mem = t; jobs.push(['mem', () => si.mem()]); }
    } else {
      jobs.push(['load', () => si.currentLoad()], ['speed', () => si.cpuCurrentSpeed()],
        ['net', () => si.networkStats('*')], ['io', () => si.disksIO()]);
      if (due('mem', CADENCE.mem, t)) { at.mem = t; jobs.push(['mem', () => si.mem()]); }
      if (due('fs', CADENCE.fs, t)) { at.fs = t; jobs.push(['fs', () => si.fsSize()]); }
      if (!noBattery && due('bat', CADENCE.battery, t)) { at.bat = t; jobs.push(['bat', () => si.battery()]); }
    }
    await fetchInto(jobs);
    if (last.bat && last.bat.hasBattery === false) noBattery = true;
    const l = last.load;
    const m = last.mem;
    const netList = Array.isArray(last.net) ? last.net : [];
    const fsList = Array.isArray(last.fs) ? last.fs : [];
    const iov = last.io;
    // Tempo di accensione da Node (os.uptime): si.time() sul Mac avvia una shell (date, ls) a ogni chiamata,
    // cioè un processo al secondo che comparirebbe nel nostro stesso elenco.
    let up = null;
    try { up = num(uptimeFn()); } catch { up = null; }

    const ifaces = netList.map((n) => ({ name: n.iface, rxSec: num(n.rx_sec), txSec: num(n.tx_sec) }));
    const counted = ifaces.filter((i) => countsInTotal(i.name));
    const devices = iov && Array.isArray(iov.disks) ? iov.disks : [];
    const total = devices.length ? { rx: sumOrNull(devices, 'rx_sec'), wx: sumOrNull(devices, 'wx_sec') } : null;
    const ioFor = (d) => {
      const dev = matchDiskIO(d, devices);
      if (dev) return { r: num(dev.rx_sec), w: num(dev.wx_sec) };
      if (fsList.length === 1 && total) return { r: total.rx, w: total.wx };
      return { r: null, w: null };
    };
    return {
      t,
      cpu: {
        load: l ? num(l.currentLoad) : null,
        perCore: l && Array.isArray(l.cpus) ? l.cpus.map((c) => num(c.load)) : [],
        // A finestra nascosta la frequenza non viene letta: il valore in cache sarebbe vecchio, quindi null.
        speedGHz: !hidden && last.speed ? num(last.speed.avg) : null,
        model: cpuModel,
      },
      mem: m
        ? { total: num(m.total), used: num(m.used), available: num(m.available), swapTotal: num(m.swaptotal), swapUsed: num(m.swapused) }
        : null,
      // Totali senza loopback né tunnel; l'elenco delle schede le tiene tutte (la pagina nasconde il loopback).
      // A finestra nascosta rete e disco non si leggono: la cache resta (per i tassi al ritorno) ma il campione dice null.
      net: hidden ? null : { rxSec: sumOrNull(counted, 'rxSec'), txSec: sumOrNull(counted, 'txSec'), ifaces },
      disks: fsList.map((d) => {
        const io = ioFor(d);
        return { mount: d.mount, label: d.fs || null, size: num(d.size), used: num(d.used), readSec: io.r, writeSec: io.w };
      }),
      // Velocità disco di sistema in byte/s (somma di disksIO().disks[]), null se non disponibile.
      diskIO: hidden ? null : { readSec: sumKnown(devices, 'rx_sec'), writeSec: sumKnown(devices, 'wx_sec') },
      battery: mapBattery(last.bat),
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

  return { sample, static: staticInfo, setHidden };
}

module.exports = { createPerf, loadBetween, countsInTotal };
