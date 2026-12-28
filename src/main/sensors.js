// Sensori (temperature, GPU, ventole) dai programmi di supporto: xm-sensors (Mac, Swift) e
// xm-sensors.exe (Windows, LibreHardwareMonitor). Il programma scrive una riga JSON
// {"hello":1,"version":…,"caps":[…]} e poi una riga ogni 2 s con la forma di SensorSnap (senza `missing`).
// Qui si calcola `missing` (cosa manca e perché) e si gestisce il programma difettoso:
//   - assente o non avviabile → helper_unavailable, nessuna eccezione;
//   - riga non JSON o di forma sbagliata → ignorata;
//   - chiuso o muto per 10 s (ucciso) → riavviato, al massimo 3 volte in 5 minuti; oltre, helper_unavailable
//     per il resto della sessione (fino a stop()/start()).
// Valori mancanti sempre null, mai inventati.
const fs = require('node:fs');
const path = require('node:path');

const DEFAULTS = { silenceMs: 10_000, maxRestarts: 3, windowMs: 300_000, restartDelayMs: 1000 };
const HELPER_NAMES = { darwin: 'xm-sensors', win32: 'xm-sensors.exe' };

// Percorso del programma: nel pacchetto `resourcesPath/helpers/<nome>`, in sviluppo `helpers/bin/<nome>`.
function resolveHelperPath({ isPackaged, resourcesPath, appRoot, platform }) {
  const name = HELPER_NAMES[platform];
  if (!name) return null;
  return isPackaged ? path.join(resourcesPath, 'helpers', name) : path.join(appRoot, 'helpers', 'bin', name);
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v) => (typeof v === 'string' && v ? v : null);
const arr = (v) => (Array.isArray(v) ? v : []);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function emptySnap() {
  return { source: null, cpu: { tempC: null, powerW: null, clocksMHz: [] }, gpus: [], temps: [], fans: [], disksHealth: [] };
}

// Riga del programma → SensorSnap pulito (senza missing); null se la forma non è quella attesa.
function normalize(o) {
  if (!isObj(o) || !isObj(o.cpu) || (o.source !== 'mac' && o.source !== 'lhm')) return null;
  return {
    source: o.source,
    cpu: {
      tempC: num(o.cpu.tempC),
      powerW: num(o.cpu.powerW),
      clocksMHz: arr(o.cpu.clocksMHz).map(num).filter((n) => n !== null),
    },
    gpus: arr(o.gpus).filter(isObj).map((g) => ({
      name: str(g.name), vendor: str(g.vendor), loadPct: num(g.loadPct), tempC: num(g.tempC),
      memUsed: num(g.memUsed), memTotal: num(g.memTotal), clockMHz: num(g.clockMHz),
      fanRpm: num(g.fanRpm), powerW: num(g.powerW),
    })),
    temps: arr(o.temps).filter((t) => isObj(t) && num(t.c) !== null)
      .map((t) => ({ group: str(t.group) || 'other', label: str(t.label) || '', c: t.c })),
    fans: arr(o.fans).filter((f) => isObj(f) && num(f.rpm) !== null).map((f) => ({ label: str(f.label) || '', rpm: f.rpm })),
    disksHealth: arr(o.disksHealth).filter(isObj)
      .map((d) => ({ name: str(d.name) || '', tempC: num(d.tempC), healthPct: num(d.healthPct) })),
  };
}

// Cosa manca e perché. Windows: la temperatura e il consumo della CPU richiedono amministratore e PawnIO;
// gli altri sensori di LibreHardwareMonitor in gran parte l'amministratore. Mac: ciò che manca non è esposto.
function computeMissing(snap, { platform, elevated, caps }) {
  const capList = arr(caps);
  const win = platform === 'win32';
  const general = win && !elevated ? 'needs_admin' : 'not_exposed';
  let cpuWhy = general;
  if (win && elevated) cpuWhy = capList.includes('pawnio') ? 'not_exposed' : 'needs_pawnio';
  const out = [];
  const add = (what, why) => out.push({ what, why });
  if (snap.cpu.tempC === null) add('cpu.temp', cpuWhy);
  if (snap.cpu.powerW === null) add('cpu.power', cpuWhy);
  if (snap.cpu.clocksMHz.length === 0) add('cpu.clocks', win ? cpuWhy : 'not_exposed');
  if (snap.gpus.length === 0) add('gpu', general);
  else {
    if (snap.gpus.every((g) => g.loadPct === null)) add('gpu.load', general);
    if (snap.gpus.every((g) => g.tempC === null)) add('gpu.temp', general);
    if (snap.gpus.every((g) => g.powerW === null)) add('gpu.power', general);
  }
  if (snap.fans.length === 0) add('fans', general);
  if (snap.disksHealth.every((d) => d.healthPct === null)) add('disks.health', general);
  return out;
}

function createSensors({
  spawn, helperPath, platform, now = Date.now, elevated = false,
  exists = (p) => fs.existsSync(p), log = () => {},
  silenceMs = DEFAULTS.silenceMs, maxRestarts = DEFAULTS.maxRestarts,
  windowMs = DEFAULTS.windowMs, restartDelayMs = DEFAULTS.restartDelayMs,
} = {}) {
  let child = null;
  let running = false;
  let unavailable = false;
  let caps = [];
  let hello = false; // caps note solo dopo il saluto del programma
  let snap = null; // ultimo SensorSnap valido (senza missing)
  let buf = '';
  let silenceTimer = null;
  let restartTimer = null;
  let restarts = []; // istanti dei riavvii, per il limite 3 in 5 minuti
  const listeners = new Set();

  function latest() {
    if (unavailable) return { ...emptySnap(), missing: [{ what: 'sensors', why: 'helper_unavailable' }] };
    if (!snap) return { ...emptySnap(), missing: [] }; // in attesa della prima riga
    return { ...snap, missing: computeMissing(snap, { platform, elevated, caps }) };
  }

  function notify() {
    const s = latest();
    for (const cb of listeners) { try { cb(s); } catch { /* un ascoltatore non ferma gli altri */ } }
  }

  function giveUp(reason) {
    log(`sensori: programma non disponibile (${reason})`);
    unavailable = true;
    snap = null;
    notify();
  }

  function clearTimers() {
    if (silenceTimer) { clearTimeout(silenceTimer); silenceTimer = null; }
    if (restartTimer) { clearTimeout(restartTimer); restartTimer = null; }
  }

  // Ogni riga (anche il saluto) rinvia il controllo del silenzio.
  function armSilence(c) {
    if (silenceTimer) clearTimeout(silenceTimer);
    silenceTimer = setTimeout(() => {
      silenceTimer = null;
      if (child !== c) return;
      log(`sensori: nessuna riga per ${silenceMs} ms, riavvio`);
      kill(c, 'SIGKILL'); // un programma bloccato può ignorare SIGTERM: niente orfani
      onExit(c);
    }, silenceMs);
  }

  function kill(c, signal) {
    try { c.kill(signal); } catch { /* già chiuso */ }
  }

  function onLine(c, line) {
    if (child !== c || !line.trim()) return;
    let o;
    try { o = JSON.parse(line); } catch { return; } // riga rotta: ignorata
    armSilence(c);
    if (isObj(o) && o.hello === 1) {
      caps = arr(o.caps).filter((x) => typeof x === 'string');
      hello = true;
      log(`sensori: programma ${str(o.version) || '?'} caps=${caps.join(',')}`);
      return;
    }
    const s = normalize(o);
    if (!s) return;
    snap = s;
    notify();
  }

  // Il programma è terminato (o è stato ucciso): riavvio entro il limite.
  function onExit(c) {
    if (child !== c) return;
    child = null;
    if (silenceTimer) { clearTimeout(silenceTimer); silenceTimer = null; }
    if (!running) return;
    const t = now();
    restarts = restarts.filter((x) => t - x < windowMs);
    if (restarts.length >= maxRestarts) { giveUp('troppi riavvii'); return; }
    restarts.push(t);
    restartTimer = setTimeout(() => { restartTimer = null; if (running) launch(); }, restartDelayMs);
  }

  function launch() {
    let c;
    try {
      // stdin in pipe: il programma si chiude quando l'app chiude stdin (o termina).
      c = spawn(helperPath, [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    } catch (e) {
      log(`sensori: avvio fallito (${e && e.message})`);
      giveUp('avvio fallito');
      return;
    }
    child = c;
    buf = '';
    c.stdout.setEncoding('utf8');
    c.stdout.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        onLine(c, line);
      }
      if (buf.length > 1_000_000) buf = ''; // riga infinita: scartata
    });
    c.stdin.on('error', () => {});
    c.on('error', (e) => { log(`sensori: errore del programma (${e && e.message})`); onExit(c); });
    c.on('exit', () => onExit(c));
    armSilence(c);
  }

  return {
    start() {
      if (running) return;
      running = true;
      unavailable = false;
      restarts = [];
      if (!helperPath || !exists(helperPath)) { giveUp(`assente: ${helperPath}`); return; }
      launch();
    },
    stop() {
      running = false;
      clearTimers();
      const c = child;
      child = null;
      if (c) {
        try { c.stdin.end(); } catch { /* già chiuso */ }
        kill(c);
      }
    },
    latest,
    // Capacità dichiarate dal programma nel saluto (es. 'pawnio'), o null se non ha ancora salutato.
    caps: () => (hello ? [...caps] : null),
    // Privilegi noti dopo l'avvio (il controllo su Windows è asincrono).
    setElevated(v) { elevated = Boolean(v); },
    onUpdate(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}

module.exports = { createSensors, resolveHelperPath, computeMissing, normalize, DEFAULTS };
