const fs = require('node:fs');
const dns = require('node:dns');
const path = require('node:path');
const { app, BrowserWindow, Menu, session, shell } = require('electron');
const { resolveDataDir } = require('./paths');

const si = require('systeminformation');
const { Reader } = require('mmdb-lib');
const { registerAppIpc, isHttps, isElevated } = require('./ipc');
const { createSensors, resolveHelperPath } = require('./sensors');
const childProcess = require('node:child_process');
const { createPerf } = require('./perf');
const { createScheduler } = require('./scheduler');
const { createProcs } = require('./procs');
const { run } = require('./run');
const { createConns, countByPid } = require('./conns');
const { createLists, REFRESH_MS } = require('./lists');
const { createIpInfo } = require('./ipinfo');
const { createSignature } = require('./signature');
const { createEnricher } = require('./enrich');

app.setPath('userData', resolveDataDir({
  platform: process.platform,
  isPackaged: app.isPackaged,
  env: process.env,
  execPath: process.execPath,
  defaultUserData: app.getPath('userData'),
}));

// Una sola copia dell'app per cartella dati: la seconda riporta in primo piano la prima.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  start();
}

const INDEX_HTML = path.join(__dirname, '..', '..', 'dist', 'renderer', 'index.html');

// Menu dell'app: su Windows nessuno (niente File/Modifica/Visualizza né link a electronjs.org);
// su Mac il minimo: app, Modifica (per la ricerca) e Finestra. Niente ricarica né strumenti di sviluppo.
function setupMenu() {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      role: 'appMenu',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      role: 'editMenu',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    { role: 'windowMenu' },
  ]));
}

// Nell'app distribuita: niente ricarica (Ctrl/Cmd+R, F5) né strumenti di sviluppo.
function isBlockedShortcut(input) {
  if (input.type !== 'keyDown') return false;
  const key = String(input.key || '').toLowerCase();
  const mod = input.control || input.meta;
  if (key === 'f5' || key === 'f12') return true;
  if (mod && key === 'r') return true;
  if (mod && (input.shift || input.alt) && ['i', 'j', 'c'].includes(key)) return true;
  return false;
}

// Campioni di prestazioni verso la pagina: ogni secondo, ogni 5 s a finestra nascosta o ridotta a icona.
function attachScheduler(win, procs, conns, enricher, sensors) {
  const perf = createPerf({ si });
  // Ultimo conteggio connessioni per pid (dal task conns), applicato ai processi prima dell'invio.
  let connCounts = new Map();
  const send = (channel, data) => {
    if (!win.isDestroyed()) win.webContents.send(channel, data);
  };
  const scheduler = createScheduler({
    tasks: {
      perf: { everyMs: 1000, hiddenEveryMs: 5000, channel: 'xm:perf', run: () => perf.sample() },
      // Processi: ogni 2 s, nessun invio a finestra nascosta.
      procs: {
        everyMs: 2000,
        hiddenEveryMs: null,
        channel: 'xm:procs',
        run: async () => {
          const list = (await procs.list()).map((p) => ({ ...p, conns: connCounts.get(p.pid) || 0 }));
          const out = enricher.onProcs(list); // firma (dalla cache) e rischio
          send('xm:alerts', enricher.alerts());
          return out;
        },
      },
      // Connessioni: ogni 3 s, nessun invio a finestra nascosta.
      conns: {
        everyMs: 3000,
        hiddenEveryMs: null,
        channel: 'xm:conns',
        run: async () => {
          const list = await conns.list();
          connCounts = countByPid(list);
          const out = enricher.onConns(list); // ip + rischio per connessione
          send('xm:alerts', enricher.alerts());
          return out;
        },
      },
      // Sensori: ogni 2 s dall'ultima riga del programma di supporto; nessun invio a finestra nascosta.
      // Il programma resta acceso anche a finestra nascosta: costa pochissimo (una lettura ogni 2 s) e
      // sospenderlo farebbe scattare il controllo del silenzio (10 s) con riavvii inutili.
      sensors: { everyMs: 2000, hiddenEveryMs: null, channel: 'xm:sensors', run: () => sensors.latest() },
    },
    send,
  });
  // Dati statici del sistema: una volta a pagina caricata e su richiesta.
  const sendSystem = async () => send('xm:system', await perf.static());
  win.webContents.on('did-finish-load', () => { sendSystem().catch(() => {}); });
  for (const ev of ['hide', 'minimize']) win.on(ev, () => scheduler.setHidden(true));
  for (const ev of ['show', 'restore']) win.on(ev, () => scheduler.setHidden(false));
  win.on('closed', () => scheduler.stop());
  scheduler.start();
}

function createWindow(procs, conns, enricher, sensors) {
  const win = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 1000,
    minHeight: 640,
    backgroundColor: '#D7DADD',
    title: 'Xtreme Monitor',
    webPreferences: {
      preload: path.join(__dirname, '..', '..', 'dist', 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  const { webContents } = win;
  // Nessuna nuova finestra (window.open, clic centrale, Maiusc+clic): i link https vanno al browser.
  webContents.setWindowOpenHandler(({ url }) => {
    if (isHttps(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  // La pagina resta sempre l'app: un link o un file trascinato non la sostituisce.
  webContents.on('will-navigate', (e) => e.preventDefault());
  webContents.on('will-redirect', (e) => e.preventDefault());
  if (app.isPackaged) {
    webContents.on('before-input-event', (e, input) => { if (isBlockedShortcut(input)) e.preventDefault(); });
  }
  win.loadFile(INDEX_HTML);
  attachScheduler(win, procs, conns, enricher, sensors);
  win.on('page-title-updated', (e) => e.preventDefault());
  return win;
}

// Avvia il programma di supporto dei sensori. XM_LOG_SENSORS=1 scrive nel terminale cosa arriva.
function startSensors() {
  const verbose = process.env.XM_LOG_SENSORS === '1';
  const log = verbose ? (m) => console.log(`[xm] ${m}`) : () => {};
  const sensors = createSensors({
    spawn: childProcess.spawn,
    helperPath: resolveHelperPath({
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      appRoot: path.join(__dirname, '..', '..'),
      platform: process.platform,
    }),
    platform: process.platform,
    log,
  });
  if (verbose) {
    sensors.onUpdate((s) => log(`sensori: cpu ${s.cpu.tempC} °C, gpu ${JSON.stringify(s.gpus[0] || null)}, `
      + `${s.temps.length} temperature, mancano ${s.missing.map((m) => `${m.what}:${m.why}`).join(' ')}`));
  }
  sensors.start();
  // Privilegi (Windows: `net session`) in sottofondo, per non ritardare la finestra.
  isElevated().then((v) => sensors.setElevated(v)).catch(() => {});
  app.on('will-quit', () => sensors.stop());
  return sensors;
}

function start() {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });

  app.whenReady().then(() => {
    setupMenu();
    const procs = createProcs({ si, run, platform: process.platform, getFileIcon: (p, o) => app.getFileIcon(p, o) });
    // Sorgente privilegiata (lsof come amministratore): la fornirà il Task 9.
    const conns = createConns({ run, platform: process.platform, privilegedSource: () => null });
    registerAppIpc({ procs });
    // Liste di IP malevoli: all'avvio e poi ogni 12 ore, in sottofondo .
    const lists = createLists({
      fetch: globalThis.fetch,
      dir: path.join(app.getPath('userData'), 'lists'),
      bundledDir: path.join(__dirname, '..', '..', 'data', 'lists'),
      userAgent: `XtremeMonitor/${app.getVersion()}`,
    });
    const refreshLists = () => { lists.refresh().catch(() => {}); };
    refreshLists();
    setInterval(refreshLists, REFRESH_MS).unref();
    // Posizione e proprietario degli IP, offline: i file DB-IP si leggono una volta all'avvio.
    // Se mancano, ipinfo risponde comunque (con valori null).
    const dataDir = path.join(__dirname, '..', '..', 'data');
    const openDb = (file) => {
      try { return new Reader(fs.readFileSync(path.join(dataDir, 'geo', file))); } catch { return null; }
    };
    let centroids = {};
    try { centroids = JSON.parse(fs.readFileSync(path.join(dataDir, 'centroids.json'), 'utf8')); } catch { centroids = {}; }
    const ipinfo = createIpInfo({
      countryDb: openDb('dbip-country-lite.mmdb'),
      asnDb: openDb('dbip-asn-lite.mmdb'),
      centroids,
      reverse: (ip) => dns.promises.reverse(ip),
    });
    // Firme dei programmi: controllate in sottofondo (massimo 4 alla volta), in cache per percorso + data.
    const signature = createSignature({ run, platform: process.platform, stat: (p) => fs.promises.stat(p) });
    const enricher = createEnricher({ ipinfo, lists, signature, platform: process.platform, env: process.env,
      // L'app stessa (e la sua cartella) non si accusa da sola: vedi risk.js.
      selfPid: process.pid, selfDir: path.dirname(process.execPath) });
    // Nessun permesso alla pagina (microfono, posizione, notifiche...): non ne serve nessuno.
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    // Sensori dal programma di supporto, avviato una volta per tutta la vita dell'app.
    const sensors = startSensors();
    createWindow(procs, conns, enricher, sensors);
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow(procs, conns, enricher, sensors);
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
