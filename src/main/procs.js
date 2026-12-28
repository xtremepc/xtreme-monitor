// Elenco dei processi (ProcInfo) con nomi comprensibili, icone e disco per processo.
// conns, sign e protected sono segnaposto: li riempiono main.js (conteggio), enrich.js (firma) e main.js (protetti, kill.js).
const fsp = require('node:fs/promises');
const posix = require('node:path').posix;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v) => (typeof v === 'string' && v.trim() !== '' ? v : null);

const ICON_CACHE_MAX = 500; // icone tenute in memoria (LRU): oltre, si scartano le meno usate
const BATCH = 25;           // percorsi per chiamata: resta sotto il limite della riga di comando
const DISK_EVERY_MS = 4000; // disco per processo: una chiamata ogni 4 s
const PS = ['-NoProfile', '-NonInteractive', '-EncodedCommand'];

// -Command non passa i parametri come $args (li riunisce nel testo da interpretare), quindi i percorsi
// viaggiano come dato: JSON in base64 dentro lo script codificato. Nessun percorso entra nel testo dello script.
// PowerShell scrive nella codepage OEM: senza questo i percorsi con accenti tornano storpiati.
const UTF8_OUT = '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ';

function encodeScript(script) {
  return Buffer.from(script, 'utf16le').toString('base64');
}

function descriptionsScript(paths) {
  const data = Buffer.from(JSON.stringify(paths), 'utf8').toString('base64');
  return UTF8_OUT + [
    "$ErrorActionPreference='SilentlyContinue'",
    `$paths = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}')) | ConvertFrom-Json`,
    '$r = foreach ($p in $paths) { $d = $null; $c = $null; try { $vi = (Get-Item -LiteralPath $p).VersionInfo; $d = $vi.FileDescription; $c = $vi.CompanyName } catch {}; [pscustomobject]@{ Path = $p; Description = $d; Company = $c } }',
    'ConvertTo-Json -InputObject @($r) -Compress',
  ].join('; ');
}

const DISK_SCRIPT = UTF8_OUT + "$ErrorActionPreference='SilentlyContinue'; ConvertTo-Json -InputObject @(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Select-Object IDProcess, IODataBytesPersec) -Compress";

function parseJsonList(stdout) {
  try {
    const v = JSON.parse(String(stdout || '').trim());
    return Array.isArray(v) ? v : (v && typeof v === 'object' ? [v] : []);
  } catch {
    return [];
  }
}

// Nome da mostrare: Windows = descrizione del file; Mac = nome del bundle .app; altrimenti il nome del file (senza .exe).
function displayName(proc, { descriptions = {}, platform } = {}) {
  const name = String(proc.name || '');
  const p = str(proc.path);
  if (platform === 'win32' && p) {
    const d = str(descriptions[p]);
    if (d) return d.trim();
  }
  if (platform === 'darwin' && p) {
    const m = /\/([^/]+)\.app(?:\/|$)/.exec(p);
    if (m) return m[1];
  }
  return name.replace(/\.exe$/i, '');
}

// getThumbnail (Mac): miniatura di Quick Look (nativeImage.createThumbnailFromPath), l'unica che dà l'icona vera di un .app.
function createProcs({ si, run, platform, getFileIcon, getThumbnail = null, now = Date.now, stat = (p) => fsp.stat(p) }) {
  const descriptions = {};       // percorso -> descrizione | null (chiesta una sola volta)
  const companies = {};          // percorso -> CompanyName | null (Windows)
  const isFile = new Map();      // Mac: candidato -> è un file?
  const icons = new Map();       // percorso -> data URL | null (LRU: l'ordine di inserimento è l'ordine d'uso)
  // Percorsi degli ultimi due elenchi inviati alla pagina: l'icona si chiede solo per questi
  // (la pagina può avere ancora l'elenco precedente).
  let knownPaths = new Set();
  let prevPaths = new Set();
  let disk = new Map();          // pid -> byte/s
  let diskAt = null;

  // Descrizioni (Windows) in sottofondo: l'elenco non le aspetta mai. Finché mancano si mostra il nome
  // del file; arrivano ai giri successivi. Un lotto di PowerShell alla volta.
  let describing = Promise.resolve();
  let describingNow = false;
  const toDescribe = new Set();
  function describeLater(paths) {
    for (const p of paths) if (!(p in descriptions)) toDescribe.add(p);
    if (describingNow || !toDescribe.size) return;
    describingNow = true;
    describing = (async () => {
      try {
        while (toDescribe.size) {
          const batch = [...toDescribe];
          toDescribe.clear();
          await loadDescriptions(batch);
        }
      } catch { /* si riprova solo per i percorsi nuovi */ } finally {
        describingNow = false;
      }
    })();
  }

  async function loadDescriptions(paths) {
    const fresh = [...new Set(paths)].filter((p) => !(p in descriptions));
    for (let i = 0; i < fresh.length; i += BATCH) {
      const batch = fresh.slice(i, i + BATCH);
      for (const p of batch) descriptions[p] = null; // anche in caso di errore non si richiede ogni 2 s
      const r = await run('powershell', [...PS, encodeScript(descriptionsScript(batch))], { timeout: 15000 });
      if (!r.ok) continue;
      for (const e of parseJsonList(r.stdout)) {
        if (e && typeof e.Path === 'string' && batch.includes(e.Path)) { descriptions[e.Path] = str(e.Description); companies[e.Path] = str(e.Company); }
      }
    }
  }

  async function loadDisk() {
    const t = now();
    if (diskAt !== null && t - diskAt < DISK_EVERY_MS) return;
    diskAt = t;
    const r = await run('powershell', [...PS, encodeScript(DISK_SCRIPT)], { timeout: 15000 });
    if (!r.ok) return; // si tiene l'ultimo valore noto
    const m = new Map();
    for (const e of parseJsonList(r.stdout)) {
      const pid = num(e && e.IDProcess);
      const b = num(e && e.IODataBytesPersec);
      if (pid !== null && b !== null) m.set(pid, b);
    }
    disk = m;
  }

  async function fileExists(p) {
    if (isFile.has(p)) return isFile.get(p);
    let ok = false;
    try { const st = await stat(p); ok = Boolean(st && st.isFile()); } catch { ok = false; }
    isFile.set(p, ok);
    return ok;
  }

  // Mac: systeminformation dà la CARTELLA di argv[0] in path e il nome in command. Si cerca il file vero:
  // cartella + command se è un file, altrimenti il comm di `ps` (se assoluto), altrimenti resta la cartella.
  async function macPaths(rows) {
    const out = new Map(); // pid -> percorso
    const missing = [];
    for (const p of rows) {
      const folder = str(p.path);
      const cmd = str(p.command);
      if (!folder) continue;
      const cand = cmd && !cmd.includes('/') ? posix.join(folder, cmd) : null;
      if (cand && await fileExists(cand)) out.set(p.pid, cand);
      else missing.push(p);
    }
    if (missing.length) {
      const r = await run('ps', ['-axo', 'pid=,comm=']);
      if (r.ok) {
        const comm = new Map();
        for (const line of String(r.stdout || '').split('\n')) {
          const m = /^\s*(\d+)\s+(.+?)\s*$/.exec(line);
          if (m) comm.set(Number(m[1]), m[2]);
        }
        for (const p of missing) {
          const c = comm.get(p.pid);
          if (c && c.startsWith('/')) out.set(p.pid, c);
        }
      }
    }
    return out;
  }

  // Righe di systeminformation con il percorso vero (Mac) e l'ora di avvio: la base di list() e snapshot().
  async function rawRows() {
    const res = await si.processes();
    const rows = (res && Array.isArray(res.list)) ? res.list : [];
    const macReal = platform === 'darwin' ? await macPaths(rows) : null;
    return rows.map((p) => {
      const started = Date.parse(String(p.started || '').replace(' ', 'T'));
      return {
        row: p,
        pid: num(p.pid),
        ppid: num(p.parentPid),
        name: String(p.name || ''),
        path: macReal ? (macReal.get(p.pid) || str(p.path)) : str(p.path),
        startTime: Number.isFinite(started) ? started : null,
      };
    });
  }

  // Lettura fresca e leggera (senza descrizioni né disco) per controllare un processo prima di chiuderlo:
  // percorso e ora di avvio sono calcolati come in list(), quindi confrontabili.
  async function snapshot() {
    return (await rawRows()).map(({ pid, ppid, name, path, startTime }) => ({ pid, ppid, name, path, startTime }));
  }

  async function list() {
    const base = await rawRows();
    if (platform === 'win32') {
      describeLater(base.map((b) => b.path).filter(Boolean));
      await loadDisk();
    }
    prevPaths = knownPaths;
    knownPaths = new Set(base.map((b) => b.path).filter((x) => typeof x === 'string'));
    return base.map(({ row: p, pid, ppid, name, path, startTime }) => {
      const rss = num(p.memRss);
      return {
        pid,
        ppid,
        name,
        displayName: displayName({ name: p.name, path }, { descriptions, platform }),
        path,
        user: str(p.user),
        cpu: num(p.cpu) ?? 0,
        memBytes: rss === null ? 0 : rss * 1024, // si dà memRss in KB
        diskSec: platform === 'win32' && disk.has(pid) ? disk.get(pid) : null,
        startTime,
        company: platform === 'win32' && path ? (companies[path] ?? null) : null,
        conns: 0,
        sign: null,
        protected: false,
      };
    });
  }

  const remember = (path, url) => {
    icons.delete(path);
    icons.set(path, url);
    while (icons.size > ICON_CACHE_MAX) icons.delete(icons.keys().next().value);
  };

  // Il percorso arriva dalla pagina: si accetta solo se è identico a uno dell'elenco processi.
  // Windows: mai percorsi di rete (\\host\share, //host/share): leggere l'icona aprirebbe una connessione
  // SMB verso quel computer, con l'autenticazione automatica di Windows.
  function allowed(path) {
    if (!str(path)) return false;
    if (platform === 'win32' && (path.startsWith('\\\\') || path.startsWith('//'))) return false;
    return knownPaths.has(path) || prevPaths.has(path);
  }

  async function icon(path) {
    if (!allowed(path)) return null;
    if (icons.has(path)) { const v = icons.get(path); remember(path, v); return v; }
    // Mac: l'icona vera è quella del pacchetto .app più esterno (Chrome, non il suo aiutante); un programma
    // fuori da un .app (demoni di sistema) avrebbe solo l'icona nera generica degli eseguibili: nessuna icona.
    let target = path;
    if (platform === 'darwin') {
      const i = path.indexOf('.app/');
      target = i > 0 ? path.slice(0, i + 4) : null;
    }
    if (!target) { remember(path, null); return null; }
    let url = null;
    try {
      // 32 px: nitida sugli schermi ad alta densità e nel dettaglio (28 px); in tabella si mostra a 16 px.
      const img = platform === 'darwin' && getThumbnail
        ? await getThumbnail(target, { width: 32, height: 32 })
        : await getFileIcon(target, { size: 'normal' });
      const empty = img && typeof img.isEmpty === 'function' && img.isEmpty();
      url = img && !empty && typeof img.toDataURL === 'function' ? img.toDataURL() : null;
    } catch {
      url = null;
    }
    remember(path, url);
    return url;
  }

  return { list, snapshot, icon, iconCacheSize: () => icons.size, ICON_CACHE_MAX, descriptionsReady: () => describing };
}

module.exports = { createProcs, displayName };
