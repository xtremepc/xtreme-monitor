// Chiusura dei processi e processi protetti.
// Regole: si rilegge sempre il processo appena prima di chiuderlo (percorso e ora di avvio devono
// coincidere con quelli mostrati), i processi protetti non si chiudono mai, nemmeno forzando.
const winPath = require('node:path').win32;
const posix = require('node:path').posix;

// Pid sempre protetti: 0 (kernel / inattività), 1 (launchd sul Mac), 4 (System su Windows).
const PROTECTED_PIDS = new Set([0, 1, 4]);

// Windows: nome (senza .exe, minuscolo) → cartelle valide relative a %SystemRoot% ('' = la cartella stessa).
// null = pseudo-processo del kernel senza file: protetto solo se non ha un percorso.
// Un nome di sistema in un'altra cartella è un imitatore (vedi risk.js): resta chiudibile.
// Senza privilegi Windows non dà il percorso dei processi di sistema: percorso null → protetto.
const WIN_PROTECTED = {
  system: null,
  registry: null,
  'secure system': null,
  'memory compression': null,
  'system idle process': null,
  smss: ['System32'],
  csrss: ['System32'],
  wininit: ['System32'],
  winlogon: ['System32'],
  services: ['System32'],
  lsass: ['System32'],
  svchost: ['System32', 'SysWOW64'],
  dwm: ['System32'],
  explorer: [''],
};

// Mac: processi vitali (minuscolo). Validi solo se il file è in una cartella di sistema
// o se non c'è percorso (kernel_task).
const MAC_PROTECTED = new Set([
  'kernel_task', 'launchd', 'windowserver', 'loginwindow', 'logd', 'configd', 'opendirectoryd',
  'notifyd', 'securityd', 'trustd', 'coreservicesd', 'diskarbitrationd', 'fseventsd', 'usereventagent',
  'powerd', 'distnoted', 'cfprefsd', 'syslogd', 'watchdogd', 'kernelmanagerd', 'mds', 'runningboardd',
]);
const MAC_SYSTEM_DIRS = ['/system/', '/usr/libexec/', '/usr/sbin/', '/sbin/', '/usr/bin/'];

const str = (v) => (typeof v === 'string' && v.trim() !== '' ? v : null);

// Partito dopo l'app? Senza selfStart si accetta (comportamento di prima); ora di avvio sconosciuta: no.
const startedAfter = (p, selfStart) => !Number.isFinite(selfStart)
  || (Number.isFinite(p && p.startTime) && p.startTime >= selfStart);

// Insieme dei pid dell'app: se stessa e tutti i discendenti (ppid) nell'elenco dato.
// selfStart (ms): un discendente vale solo se partito dopo l'app; così un orfano il cui ppid è stato
// riutilizzato dal nostro pid (partito prima) non diventa «nostro».
function selfTree(list, selfPid, selfStart = null) {
  const out = new Set([selfPid]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of list || []) {
      if (p && !out.has(p.pid) && out.has(p.ppid) && startedAfter(p, selfStart)) { out.add(p.pid); grew = true; }
    }
  }
  return out;
}

function isProtectedWin(name, file, env) {
  const base = (file ? winPath.basename(file) : name).toLowerCase().replace(/\.exe$/, '');
  const byName = name.toLowerCase().replace(/\.exe$/, '');
  const key = Object.prototype.hasOwnProperty.call(WIN_PROTECTED, byName) ? byName : base;
  if (!Object.prototype.hasOwnProperty.call(WIN_PROTECTED, key)) return false;
  const dirs = WIN_PROTECTED[key];
  if (!file) return true;
  if (dirs === null) return false;
  const sysRoot = (env.SystemRoot || env.windir || 'C:\\Windows').toLowerCase();
  const dir = winPath.dirname(file).toLowerCase().replace(/\\+$/, '');
  return dirs.some((d) => dir === (d ? winPath.join(sysRoot, d.toLowerCase()) : sysRoot));
}

function isProtectedMac(name, file) {
  const byName = name.toLowerCase();
  const base = file ? posix.basename(file).toLowerCase() : '';
  if (!MAC_PROTECTED.has(byName) && !MAC_PROTECTED.has(base)) return false;
  if (!file) return true;
  const low = file.toLowerCase();
  return MAC_SYSTEM_DIRS.some((d) => low.startsWith(d));
}

// Vero se il processo non va mai chiuso dall'app.
// opts.selfPids: pid dell'app e dei suoi figli (vedi selfTree); opts.env: per %SystemRoot%.
function isProtected(proc, platform, { selfPids = null, env = process.env } = {}) {
  if (!proc || !Number.isInteger(proc.pid)) return true; // nel dubbio non si chiude
  if (PROTECTED_PIDS.has(proc.pid)) return true;
  if (selfPids && selfPids.has(proc.pid)) return true;
  const name = String(proc.name || '');
  const file = str(proc.path);
  if (platform === 'win32') return isProtectedWin(name, file, env || {});
  if (platform === 'darwin') return isProtectedMac(name, file);
  return false;
}

// Stesso percorso: su Windows senza distinzione tra maiuscole e minuscole.
function samePath(a, b, platform) {
  if (a === null || b === null || a === undefined || b === undefined) return (a ?? null) === (b ?? null);
  return platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

// Messaggi di accesso negato di taskkill (la codepage OEM può storpiare gli accenti).
const DENIED = /denied|negato|verweigert|refus|denegado|negado/i;
// taskkill senza /F rifiutato: il processo si chiude solo forzando (processi senza finestra).
const FORCE_ONLY = /forcefully|\/F\b/i;
const GENTLE_WAIT_MS = 1500; // dopo una chiusura gentile si ricontrolla se il processo è ancora vivo

function createKiller({
  run, platform, getProc, selfPid, selfStart = null, env = process.env,
  signal = (pid, sig) => process.kill(pid, sig),
  sleep = (ms) => new Promise((r) => { setTimeout(r, ms); }),
}) {
  // Stesso processo ancora vivo? getProc(pid, { fresh: true }) chiede una lettura nuova.
  async function stillAlive(pid, startTime) {
    let again = null;
    try { again = await getProc(pid, { fresh: true }); } catch { again = null; }
    return Boolean(again && again.startTime === startTime);
  }

  // Dopo una chiusura gentile: se dopo ~1,5 s il processo c'è ancora, la pagina può proporre di forzare.
  async function afterGentle(pid, startTime) {
    await sleep(GENTLE_WAIT_MS);
    return (await stillAlive(pid, startTime)) ? { ok: false, reason: 'still_running' } : { ok: true };
  }

  // L'app stessa o un suo discendente? Si risale la catena dei genitori (al massimo 64 passi);
  // ogni anello deve essere partito dopo l'app (selfStart), altrimenti è un orfano con il ppid riutilizzato.
  async function isSelfOrChild(proc) {
    let cur = proc;
    for (let i = 0; cur && i < 64; i += 1) {
      if (cur.pid === selfPid) return true;
      if (!startedAfter(cur, selfStart)) return false;
      if (!Number.isInteger(cur.ppid) || cur.ppid <= 0 || cur.ppid === cur.pid) return false;
      cur = await getProc(cur.ppid);
    }
    return false;
  }

  async function killWin(pid, force, startTime) {
    const r = await run('taskkill', ['/PID', String(pid), ...(force ? ['/F'] : [])]);
    if (r.ok) return force ? { ok: true } : afterGentle(pid, startTime);
    if (r.code === 128) return { ok: false, reason: 'gone' };
    const text = `${r.stdout || ''}\n${r.stderr || ''}`;
    if (DENIED.test(text)) return { ok: false, reason: 'needs_admin' };
    if (!force && FORCE_ONLY.test(text)) return { ok: false, reason: 'needs_force' };
    // Messaggio non riconosciuto (altra lingua), codice 1, processo ancora vivo: serve la chiusura forzata.
    if (!force && r.code === 1 && await stillAlive(pid, startTime)) return { ok: false, reason: 'needs_force' };
    return { ok: false, reason: 'failed' };
  }

  // Mac, processo di un altro utente: una richiesta della password per ogni chiusura.
  // Nessun canale di comandi verso root. La richiesta può restare aperta a lungo: root ricontrolla
  // l'ora di avvio (lstart) subito prima del segnale, così un pid riutilizzato nel frattempo non si tocca.
  async function killMacAdmin(pid, force, startTime) {
    const ps = await run('/usr/bin/env', ['LC_ALL=C', '/bin/ps', '-o', 'lstart=', '-p', String(pid)]);
    if (!ps.ok) return { ok: false, reason: 'gone' }; // ps esce con 1 se il pid non c'è
    const lstart = canonicalLstart(ps.stdout);
    // Prima della richiesta: l'lstart letto ora deve corrispondere all'ora di avvio mostrata (entro 1 s).
    const epoch = lstartToEpoch(lstart);
    if (epoch === null || Math.abs(epoch - startTime) >= 1000) return { ok: false, reason: 'changed' };
    let script;
    try {
      script = macAdminKillAppleScript({ pid, force, lstart });
    } catch {
      return { ok: false, reason: 'failed' };
    }
    const r = await run('osascript', ['-e', script], { timeout: 300_000 });
    if (r.ok) return force ? { ok: true } : afterGentle(pid, startTime);
    const text = `${r.stdout || ''}\n${r.stderr || ''}`;
    if (/-128\b/.test(text)) return { ok: false, reason: 'cancelled' };
    if (/XM_CHANGED/.test(text)) {
      try { signal(pid, 0); } catch (e) { if (e && e.code === 'ESRCH') return { ok: false, reason: 'gone' }; }
      return { ok: false, reason: 'changed' };
    }
    if (/no such process/i.test(text)) return { ok: false, reason: 'gone' };
    return { ok: false, reason: 'failed' };
  }

  async function killMac(pid, force, startTime) {
    try {
      signal(pid, force ? 'SIGKILL' : 'SIGTERM');
    } catch (e) {
      if (e && e.code === 'ESRCH') return { ok: false, reason: 'gone' };
      if (e && e.code === 'EPERM') return { ok: false, reason: 'needs_admin' };
      return { ok: false, reason: 'failed' };
    }
    return force ? { ok: true } : afterGentle(pid, startTime);
  }

  // Prima chiusura gentile (SIGTERM / taskkill senza /F); forzata solo con force:true,
  // che la pagina chiede dopo una seconda conferma.
  async function kill(target, { force = false, admin = false } = {}) {
    const pid = target && target.pid;
    if (!Number.isInteger(pid) || pid <= 0) return { ok: false, reason: 'failed' };
    if (PROTECTED_PIDS.has(pid) || pid === selfPid) return { ok: false, reason: 'protected' };
    let cur;
    try { cur = await getProc(pid); } catch { cur = null; }
    if (!cur) return { ok: false, reason: 'gone' };
    const wantPath = target.path ?? null;
    const wantStart = target.startTime ?? null;
    // Senza ora di avvio non si può escludere un pid riutilizzato: non si chiude.
    if (wantStart === null || cur.startTime === null || cur.startTime === undefined) return { ok: false, reason: 'changed' };
    if (!samePath(cur.path ?? null, wantPath, platform) || cur.startTime !== wantStart) {
      return { ok: false, reason: 'changed' };
    }
    if (typeof target.name === 'string' && target.name.toLowerCase() !== String(cur.name || '').toLowerCase()) {
      return { ok: false, reason: 'changed' };
    }
    if (isProtected(cur, platform, { env }) || await isSelfOrChild(cur)) return { ok: false, reason: 'protected' };
    const f = force === true;
    if (platform === 'win32') return killWin(pid, f, wantStart);
    if (platform === 'darwin') return admin === true ? killMacAdmin(pid, f, wantStart) : killMac(pid, f, wantStart);
    return { ok: false, reason: 'failed' };
  }

  return { kill };
}

// ---------- Mac: chiusura come amministratore ----------

// lstart di `ps` (LC_ALL=C) con gli spazi ridotti a uno: «Thu Dec 10 23:55:42 2026».
const LSTART_RE = /^[A-Z][a-z]{2} [A-Z][a-z]{2} [0-9]{1,2} [0-9]{2}:[0-9]{2}:[0-9]{2} [0-9]{4}$/;
const canonicalLstart = (text) => String(text || '').split(/\s+/).filter(Boolean).join(' ');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// lstart (ora locale) → millisecondi, come l'ora di avvio dei processi (anch'essa locale). null se non valido.
function lstartToEpoch(lstart) {
  if (typeof lstart !== 'string' || !LSTART_RE.test(lstart)) return null;
  const [, mon, day, hms, year] = lstart.split(' ');
  const m = MONTHS.indexOf(mon);
  if (m < 0) return null;
  const [h, mi, se] = hms.split(':').map(Number);
  const t = new Date(Number(year), m, Number(day), h, mi, se).getTime();
  return Number.isFinite(t) ? t : null;
}

// Script di shell per root: solo il pid (intero), un segnale fisso e l'lstart validato con LSTART_RE.
function buildMacAdminKillShell({ pid, force, lstart }) {
  if (!Number.isInteger(pid) || pid <= 1) throw new Error('pid non valido');
  if (typeof lstart !== 'string' || !LSTART_RE.test(lstart)) throw new Error('lstart non valido');
  const sig = force === true ? 'KILL' : 'TERM';
  return `[ "$(LC_ALL=C /bin/ps -o lstart= -p ${pid} | /usr/bin/awk '{print $1,$2,$3,$4,$5}')" = "${lstart}" ] `
    + `|| { echo XM_CHANGED >&2; exit 3; }; /bin/kill -${sig} ${pid}`;
}

// Stringa AppleScript tra virgolette: prima le barre rovesciate, poi le virgolette.
function appleScriptString(s) {
  return `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function macAdminKillAppleScript(args) {
  return `do shell script ${appleScriptString(buildMacAdminKillShell(args))} with administrator privileges`;
}

// Validazione degli argomenti arrivati dalla pagina. null se qualcosa non va.
function validateKillRequest(target, opts) {
  if (!target || typeof target !== 'object') return null;
  const { pid, path, startTime, name } = target;
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (!(name === undefined || name === null || typeof name === 'string')) return null;
  if (!(path === null || typeof path === 'string')) return null;
  if (!(startTime === null || (typeof startTime === 'number' && Number.isFinite(startTime)))) return null;
  const o = opts === undefined || opts === null ? {} : opts;
  if (typeof o !== 'object') return null;
  const force = o.force === undefined ? false : o.force;
  const admin = o.admin === undefined ? false : o.admin;
  if (typeof force !== 'boolean' || typeof admin !== 'boolean') return null;
  const t = typeof name === 'string' ? { pid, path, startTime, name } : { pid, path, startTime };
  return { target: t, opts: { force, admin } };
}

// Gestore IPC: la pagina può chiudere solo i pid dell'ultimo elenco che il processo principale le ha
// inviato, con lo stesso percorso e la stessa ora di avvio. getListed() → Map pid → { path, startTime }.
function createKillHandler({ killer, getListed }) {
  return async (target, opts) => {
    const v = validateKillRequest(target, opts);
    if (!v) return { ok: false, reason: 'invalid' };
    const listed = getListed().get(v.target.pid);
    if (!listed) return { ok: false, reason: 'invalid' };
    if ((listed.path ?? null) !== v.target.path || (listed.startTime ?? null) !== v.target.startTime) {
      return { ok: false, reason: 'changed' };
    }
    return killer.kill(v.target, v.opts);
  };
}

module.exports = {
  isProtected, selfTree, createKiller, validateKillRequest, createKillHandler, PROTECTED_PIDS,
  appleScriptString, buildMacAdminKillShell, macAdminKillAppleScript, canonicalLstart, lstartToEpoch,
};
