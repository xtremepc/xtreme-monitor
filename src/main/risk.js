// Motore di rischio: livello 0 normale, 1 da controllare, 2 sospetto.
// Regola d'oro (spec, «Cose da evitare»): niente falsi allarmi sui programmi comuni.
// Il livello 2 richiede indizi forti; il dubbio resta «da controllare»; una firma sconosciuta
// (controllo fallito, in timeout o non ancora fatto) non produce mai un motivo di firma.
// Risk = { level, reasons:[{ code, params }] }. Valori mancanti: null.
const path = require('node:path');

// Editori fidati: il nome dell'organizzazione nel certificato (Windows: O= del soggetto; Mac: Authority)
// si confronta senza maiuscole e a parola intera (così «Intel» non coincide con «Intelligent...»).
// Un programma con firma valida di uno di questi non riceve mai i motivi deboli
// (non firmato, porta sospetta, in ascolto da cartella utente).
const TRUSTED_PUBLISHERS = [
  'Microsoft', 'Apple', 'Google', 'Mozilla', 'Valve', 'Adobe', 'Intel', 'NVIDIA', 'AMD',
  'Advanced Micro Devices', 'Realtek', 'Dropbox', 'Zoom', 'Spotify', 'Oracle', 'Logitech',
  'Brave', 'Opera', 'Discord', 'Slack', 'Cisco',
  // Antivirus principali
  'Avast', 'AVG', 'Avira', 'Bitdefender', 'ESET', 'Kaspersky', 'Malwarebytes', 'McAfee',
  'Norton', 'NortonLifeLock', 'Gen Digital', 'Symantec', 'Sophos', 'Trend Micro', 'F-Secure',
  'Panda', 'WatchGuard',
];

// Programmi di controllo remoto (nome del file senza .exe, minuscolo, a inizio nome).
// Anche se firmati restano «da controllare» quando hanno connessioni: li usa il tecnico o l'utente,
// ma sono anche lo strumento preferito delle truffe di assistenza.
const REMOTE_ACCESS_PREFIXES = [
  'anydesk', 'teamviewer', 'rustdesk', 'ultraviewer', 'screenconnect', 'connectwise',
  'splashtop', 'srservice', 'srmanager', 'remoting_host', 'chromoting', 'winvnc', 'tvnserver',
  'tvnviewer', 'vncserver', 'vncviewer', 'uvnc_service', 'ultravnc', 'tightvnc', 'realvnc',
  'logmein', 'ammyy', 'supremo', 'aeroadmin', 'remotepc',
];

// Porte tipiche di strumenti malevoli (backdoor, shell inverse, IRC dei bot).
const SUSPICIOUS_PORTS = [4444, 1337, 31337, 6666, 6667, 6668, 6669, 12345, 54321];

// Nomi di sistema Windows con la sola cartella (relativa a %SystemRoot%) in cui esistono davvero.
// '' = la cartella di Windows stessa. Solo nomi con posizione unica e ben nota.
const SYSTEM_NAMES = {
  'svchost.exe': ['System32', 'SysWOW64'],
  'lsass.exe': ['System32'],
  'csrss.exe': ['System32'],
  'winlogon.exe': ['System32'],
  'services.exe': ['System32'],
  'smss.exe': ['System32'],
  'wininit.exe': ['System32'],
  'taskhostw.exe': ['System32'],
  'dllhost.exe': ['System32', 'SysWOW64'],
  'spoolsv.exe': ['System32'],
  'conhost.exe': ['System32'],
  'explorer.exe': ['', 'SysWOW64'],
};

// Mac: cartelle di sistema protette (SIP); i loro programmi non ricevono motivi deboli.
const MAC_SYSTEM_DIRS = ['/System', '/usr/libexec', '/usr/sbin', '/usr/bin', '/bin', '/sbin', '/usr/lib', '/Library/Apple'];
// Mac: cartelle temporanee.
const MAC_TEMP_DIRS = ['/tmp/', '/private/tmp/', '/private/var/folders/', '/var/folders/'];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Solo a INIZIO nome (^nome\b): «Mario Google» o «Fake Microsoft» non sono fidati.
const TRUSTED_RE = new RegExp(`^(${TRUSTED_PUBLISHERS.map((p) => escapeRe(p.toLowerCase())).join('|')})($|[^a-z0-9])`);

// Produttore dell'app stessa (CompanyName del file, solo Windows). Si può falsificare (basta scriverlo
// nei metadati di un exe): rischio accettato, perché il caso reale è l'app portatile non firmata che
// gira da %TEMP% o da Downloads e non deve accusare sé stessa. Resta comunque valida la lista IP.
const SELF_COMPANY = 'xtreme pc s.a.s. di ferrero carlo & c.';

function isTrustedPublisher(name) {
  return typeof name === 'string' && name !== '' && TRUSTED_RE.test(name.toLowerCase());
}

function isRemoteAccessTool(name) {
  if (typeof name !== 'string') return false;
  const n = name.toLowerCase().replace(/\.exe$/, '');
  return REMOTE_ACCESS_PREFIXES.some((p) => n.startsWith(p));
}

// Discendente del pid dato? Con selfStart, ogni anello della catena deve essere partito dopo l'app:
// un orfano con il ppid riutilizzato (partito prima) non è nostro. Ora di avvio sconosciuta: non nostro.
function isDescendant(pr, selfPid, selfStart, getProc) {
  if (selfPid === null || selfPid === undefined) return false;
  let cur = pr;
  for (let i = 0; cur && i < 50; i++) { // 50: protegge da cicli nei ppid
    if (cur.pid === selfPid) return true;
    if (Number.isFinite(selfStart) && !(Number.isFinite(cur.startTime) && cur.startTime >= selfStart)) return false;
    cur = getProc(cur.ppid);
  }
  return false;
}

const connKey = (c) => `${c.pid ?? ''}|${c.proto}|${c.localAddr}:${c.localPort}|${c.remoteAddr ?? ''}:${c.remotePort ?? ''}`;

const NONE = () => ({ level: 0, reasons: [] });
const LEVELS = { listed_ip: 2, fake_system_name: 2, unsigned_temp_internet: 2, remote_access_active: 1, unsigned_internet: 1, suspicious_port: 1, tor_exit: 1, public_listener_user_dir: 1 };

// Prefisso di cartella: confronto senza maiuscole, sui separatori della piattaforma.
function makePathTools(platform, env) {
  const win = platform === 'win32';
  const p = win ? path.win32 : path.posix;
  const norm = (x) => (win ? p.normalize(String(x)).toLowerCase() : p.normalize(String(x)));
  const under = (file, dir) => {
    if (!file || !dir) return false;
    const d = norm(dir).replace(/[\\/]+$/, '');
    const f = norm(file);
    return f === d || f.startsWith(d + p.sep);
  };
  return { win, p, norm, under };
}

// Cartelle che non diventano mai «dell'app» (né i loro antenati): con lo zip estratto in Downloads, in C:\
// o in E:\ ogni programma lì accanto sarebbe esente.
function userDirs(platform, env) {
  const win = platform === 'win32';
  const p = win ? path.win32 : path.posix;
  const out = [];
  const profile = win ? env.USERPROFILE : env.HOME;
  if (profile) out.push(profile, p.join(profile, 'Downloads'));
  if (win) {
    for (const d of [env.TEMP, env.TMP]) if (d) out.push(d);
    if (env.LOCALAPPDATA) out.push(p.join(env.LOCALAPPDATA, 'Temp'));
    out.push(p.join(env.SystemRoot || env.windir || 'C:\\Windows', 'Temp'));
  } else {
    out.push(...MAC_TEMP_DIRS, '/Applications', '/Users');
    if (env.TMPDIR) out.push(env.TMPDIR);
  }
  return out;
}

// Percorsi dell'app stessa: { files: confronti esatti, dirs: cartelle esenti }.
// files: process.execPath e (Windows, exe portatile) PORTABLE_EXECUTABLE_FILE.
// dirs: Windows process.resourcesPath (lì vivono i programmi di supporto); Mac il pacchetto .app intero,
// ricavato da execPath (…/X.app/Contents/MacOS/X). Mai una radice di disco, Downloads, il profilo o Temp.
function buildSelfPaths({ platform, env = {}, execPath = null, resourcesPath = null } = {}) {
  const { win, p, norm, under } = makePathTools(platform, env);
  const abs = (x) => typeof x === 'string' && x !== '' && p.isAbsolute(x);
  const files = [execPath, win ? env.PORTABLE_EXECUTABLE_FILE : null].filter(abs);
  const cand = [];
  const bundle = !win && abs(execPath) ? /^(.*?\.app)\/Contents\/MacOS\/[^/]+$/.exec(execPath) : null;
  if (bundle) cand.push(bundle[1]);
  else if (abs(resourcesPath)) cand.push(resourcesPath);
  const forbidden = userDirs(platform, env).filter(abs);
  const dirs = [];
  for (const d of cand) {
    const clean = d.length > 1 ? d.replace(/[\\/]+$/, '') : d;
    const n = norm(clean.endsWith(':') ? clean + p.sep : clean);
    const root = p.parse(n).root;
    if (!clean || n === root || n.replace(/[\\/]+$/, '') === root.replace(/[\\/]+$/, '')) continue; // radice
    if (forbidden.some((f) => under(f, clean))) continue; // Downloads, profilo, Temp o un loro antenato
    dirs.push(clean);
  }
  return { files, dirs };
}

// selfPid: process.pid; selfPaths: buildSelfPaths(...); selfStart: ora di avvio dell'app (ms), per scartare
// gli orfani il cui ppid è stato riutilizzato dal nostro pid.
function assess({ procs = [], conns = [], ipinfo, platform, env = {}, selfPid = null, selfPaths = null, selfStart = null } = {}) {
  const { win, p, norm, under } = makePathTools(platform, env);
  const selfFiles = (selfPaths && Array.isArray(selfPaths.files) ? selfPaths.files : []).map(norm);
  const selfDirs = selfPaths && Array.isArray(selfPaths.dirs) ? selfPaths.dirs : [];
  const sysRoot = env.SystemRoot || env.windir || 'C:\\Windows';
  const profile = win ? env.USERPROFILE : env.HOME;

  // Cartelle «temporanee o di download» con il tipo da mostrare.
  const tempDirs = [];
  if (win) {
    if (env.TEMP) tempDirs.push([env.TEMP, 'temp']);
    if (env.TMP) tempDirs.push([env.TMP, 'temp']);
    if (env.LOCALAPPDATA) tempDirs.push([p.join(env.LOCALAPPDATA, 'Temp'), 'temp']);
    tempDirs.push([p.join(sysRoot, 'Temp'), 'temp']);
    if (profile) tempDirs.push([p.join(profile, 'Downloads'), 'downloads']);
  } else {
    for (const d of MAC_TEMP_DIRS) tempDirs.push([d, 'temp']);
    if (profile) tempDirs.push([p.join(profile, 'Downloads'), 'downloads']);
  }
  const folderKind = (file) => {
    for (const [d, kind] of tempDirs) if (under(file, d)) return kind;
    return null;
  };
  const isSystemLocation = (file) => {
    if (!file) return false;
    if (win) return under(file, p.join(sysRoot, 'System32')) || under(file, p.join(sysRoot, 'SysWOW64'));
    return MAC_SYSTEM_DIRS.some((d) => under(file, d));
  };

  const procByPid = new Map();
  for (const pr of procs) procByPid.set(pr.pid, pr);

  // L'app stessa: il suo processo, i suoi discendenti (avviati dopo di lei), il suo eseguibile, i suoi
  // programmi di supporto (selfPaths) e (Windows) i programmi con il nostro CompanyName.
  // Esenti da ogni motivo tranne listed_ip (prova esterna).
  const isSelf = (pr) => {
    if (!pr) return false;
    if (win && typeof pr.company === 'string' && pr.company.trim().toLowerCase() === SELF_COMPANY) return true;
    if (pr.path && selfFiles.includes(norm(pr.path))) return true;
    if (pr.path && selfDirs.some((d) => under(pr.path, d))) return true;
    return isDescendant(pr, selfPid, selfStart, (pid) => procByPid.get(pid));
  };

  // Connessioni per pid, con il loro ip e i motivi propri.
  const byConn = new Map();
  const connsByPid = new Map();
  const ipOf = new Map();
  const lookup = (addr) => {
    if (!ipOf.has(addr)) {
      let info = null;
      try { info = ipinfo && ipinfo.lookup(addr); } catch { info = null; }
      ipOf.set(addr, info);
    }
    return ipOf.get(addr);
  };

  // Un processo è «a posto» per i motivi deboli se ha firma valida di un editore fidato
  // o sta in una cartella di sistema protetta.
  const weakExempt = (pr) => Boolean(pr && ((pr.sign && pr.sign.status === 'signed' && pr.sign.trusted) || isSystemLocation(pr.path)));

  for (const c of conns) {
    const risk = NONE();
    byConn.set(connKey(c), risk);
    const info = c.remoteAddr ? lookup(c.remoteAddr) : null;
    const isPublic = Boolean(info && info.scope === 'public');
    const entry = { conn: c, risk, isPublic, info };
    if (!connsByPid.has(c.pid)) connsByPid.set(c.pid, []);
    connsByPid.get(c.pid).push(entry);
    if (!isPublic) continue; // locale/loopback/sconosciuto: mai motivi
    const base = { ip: c.remoteAddr, port: c.remotePort, countryCode: (info && info.countryCode) || null };
    const listed = Array.isArray(info.listed) ? info.listed : [];
    const bad = listed.filter((l) => l !== 'tor-exit');
    if (bad.length) risk.reasons.push({ code: 'listed_ip', params: { ...base, lists: [...bad] } });
    if (listed.includes('tor-exit')) risk.reasons.push({ code: 'tor_exit', params: { ...base } });
    const pr = procByPid.get(c.pid);
    if (isSelf(pr)) { // solo listed_ip
      risk.reasons = risk.reasons.filter((r) => r.code === 'listed_ip');
      risk.level = risk.reasons.length ? 2 : 0;
      continue;
    }
    if (SUSPICIOUS_PORTS.includes(c.remotePort) && !weakExempt(pr)) {
      risk.reasons.push({ code: 'suspicious_port', params: { ...base } });
    }
    risk.level = Math.max(0, ...risk.reasons.map((r) => LEVELS[r.code]));
  }

  const byPid = new Map();
  const alerts = [];
  for (const pr of procs) {
    const mine = connsByPid.get(pr.pid) || [];
    const reasons = [];
    const sign = pr.sign || null;
    const unsigned = Boolean(sign && sign.status === 'unsigned' && !sign.trusted); // unknown/null: mai
    // Firma ad hoc (Mac, ogni binario nativo su Apple Silicon ne ha almeno una): vale come «non firmato»
    // solo per unsigned_temp_internet, mai per unsigned_internet né public_listener_user_dir.
    const adhoc = Boolean(sign && sign.adhoc);
    const exempt = weakExempt(pr);
    const self = isSelf(pr);
    const publicConns = mine.filter((e) => e.isPublic);
    const internet = publicConns.length > 0;
    const kind = pr.path ? folderKind(pr.path) : null;

    // Nome di sistema da cartella sbagliata (solo Windows); WinSxS ospita copie legittime.
    if (win && pr.path && !self) {
      const dirs = SYSTEM_NAMES[String(pr.name || '').toLowerCase()];
      if (dirs && !under(pr.path, p.join(sysRoot, 'WinSxS'))) {
        const dir = norm(p.dirname(pr.path));
        const ok = dirs.some((d) => norm(d ? p.join(sysRoot, d) : sysRoot) === dir);
        if (!ok && norm(p.basename(pr.path)) === String(pr.name).toLowerCase()) {
          reasons.push({ code: 'fake_system_name', params: { name: pr.name, folder: p.dirname(pr.path) } });
        }
      }
    }

    if (unsigned && !exempt && !self && internet) {
      const translocated = !win && pr.path && pr.path.includes('/AppTranslocation/'); // app approvate da Gatekeeper
      if (kind && translocated) { /* niente */ } else if (kind) reasons.push({ code: 'unsigned_temp_internet', params: { folder: kind } });
      else if (!adhoc) reasons.push({ code: 'unsigned_internet', params: {} });
    }

    if (!self && isRemoteAccessTool(pr.name) && internet) {
      reasons.push({ code: 'remote_access_active', params: { name: pr.name } });
    }

    // In ascolto su tutte le interfacce da una cartella utente: solo se la firma c'è ed è nota come
    // assente o di un editore non in elenco (unknown/non controllata: niente).
    if (profile && pr.path && under(pr.path, profile) && !exempt && !self && !adhoc && sign && (sign.status === 'unsigned' || (sign.status === 'signed' && !sign.trusted))) {
      const l = mine.find((e) => e.conn.state === 'listen' && (e.conn.localAddr === '0.0.0.0' || e.conn.localAddr === '::'));
      if (l) reasons.push({ code: 'public_listener_user_dir', params: { port: l.conn.localPort } });
    }

    // Motivi delle connessioni, senza doppioni.
    const seen = new Set(reasons.map((r) => r.code));
    for (const e of mine) {
      for (const r of e.risk.reasons) {
        const k = `${r.code}|${r.params.ip}|${r.params.port}`;
        if (seen.has(k)) continue;
        seen.add(k);
        reasons.push(r);
      }
    }

    reasons.sort((a, b) => LEVELS[b.code] - LEVELS[a.code]);
    const level = reasons.length ? Math.max(...reasons.map((r) => LEVELS[r.code])) : 0;
    const risk = { level, reasons };
    byPid.set(pr.pid, risk);
    if (level >= 1) alerts.push({ pid: pr.pid, level, reasons });
  }
  alerts.sort((a, b) => b.level - a.level);
  return { byPid, byConn, alerts };
}

module.exports = {
  assess, connKey, buildSelfPaths, isDescendant, isTrustedPublisher, isRemoteAccessTool,
  TRUSTED_PUBLISHERS, REMOTE_ACCESS_PREFIXES, SUSPICIOUS_PORTS, SYSTEM_NAMES,
};
