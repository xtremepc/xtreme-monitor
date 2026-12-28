const fs = require('node:fs');
const dns = require('node:dns');
const path = require('node:path');
const { app, BrowserWindow, Menu, nativeImage, session, shell } = require('electron');
const { resolveDataDir, resolveBundledData } = require('./paths');

const si = require('systeminformation');
const { Reader } = require('mmdb-lib');
const { registerAppIpc, isElevated } = require('./ipc');
const { isAllowedExternal } = require('./links');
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
const { buildSelfPaths } = require('./risk');
const { createStore } = require('./store');
const { createElevator, acquireLock } = require('./elevate');
const { createKiller, createKillHandler, isProtected, selfTree } = require('./kill');
const { createFake } = require('./fake');
const { createUpdater } = require('./updates');

app.setPath('userData', resolveDataDir({
  platform: process.platform,
  isPackaged: app.isPackaged,
  env: process.env,
  execPath: process.execPath,
  defaultUserData: app.getPath('userData'),
}));

// Una sola copia dell'app per cartella dati: la seconda riporta in primo piano la prima.
// La copia avviata da «Sblocca tutto» su Windows (--xm-elevated) parte mentre la vecchia sta ancora
// chiudendo: aspetta fino a 5 s che il blocco si liberi invece di uscire subito (vedi elevate.js).
acquireLock({ app }).then((ok) => {
  if (ok) start();
  else app.quit();
});

// Ora di avvio dell'app (ms, arrotondata al secondo come le ore di avvio dell'elenco processi): un processo
// con il ppid uguale al nostro pid ma partito prima è un orfano con il pid riutilizzato, non un nostro figlio.
// Margine di 2 s: i processi figli di Chromium (GPU, rete) possono partire poco prima dell'istante ricavato da
// process.uptime(); senza margine uscirebbero dall'albero dell'app in selfTree (kill.js).
const SELF_START_MARGIN_MS = 2000;
const SELF_START = Math.floor((Date.now() - process.uptime() * 1000) / 1000) * 1000 - SELF_START_MARGIN_MS;

const INDEX_HTML = path.join(__dirname, '..', '..', 'dist', 'renderer', 'index.html');
// Dati inclusi: nel pacchetto in Resources/data (fuori da app.asar), in sviluppo in data/.
const BUNDLED_DATA = resolveBundledData({
  isPackaged: app.isPackaged, resourcesPath: process.resourcesPath, appRoot: path.join(__dirname, '..', '..'),
});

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

// Fonti vere dei dati: prestazioni, processi (con firma e rischio), connessioni (con ip e rischio), avvisi, sensori.
// hooks.onProcs(list): riceve l'elenco appena inviato alla pagina (per la chiusura dei processi).
function realSources(procs, conns, enricher, sensors, hooks) {
  const perf = createPerf({ si });
  // Ultimo conteggio connessioni per pid (dal task conns), applicato ai processi prima dell'invio.
  let connCounts = new Map();
  return {
    perf,
    procs: async () => {
      const raw = await procs.list();
      // Protetti: processi vitali, l'app stessa e i suoi figli (kill.js).
      const self = selfTree(raw, process.pid, SELF_START);
      const list = raw.map((p) => ({ ...p, conns: connCounts.get(p.pid) || 0,
        protected: isProtected(p, process.platform, { selfPids: self }) }));
      const out = enricher.onProcs(list); // firma (dalla cache) e rischio
      hooks.onProcs(out);
      return out;
    },
    conns: async () => {
      const list = await conns.list();
      connCounts = countByPid(list);
      return enricher.onConns(list); // ip + rischio per connessione
    },
    alerts: () => enricher.alerts(),
    sensors: () => sensors.latest(),
  };
}

// Fonti finte (XM_FAKE_DATA=1, vedi fake.js): stessi canali e stesse forme, nessun comando di sistema.
function fakeSources(fake) {
  return {
    perf: { sample: async () => fake.perfSample(), static: async () => fake.perfStatic() },
    procs: async () => fake.snapshot().procs,
    conns: async () => fake.snapshot().conns,
    alerts: () => fake.snapshot().alerts,
    sensors: () => fake.sensors(),
  };
}

// Invio alla pagina. Prestazioni ogni secondo (ogni 5 s a finestra nascosta o ridotta a icona).
function attachScheduler(win, src) {
  const send = (channel, data) => {
    if (!win.isDestroyed()) win.webContents.send(channel, data);
  };
  const scheduler = createScheduler({
    tasks: {
      perf: { everyMs: 1000, hiddenEveryMs: 5000, channel: 'xm:perf', run: () => src.perf.sample() },
      // Processi: ogni 2 s, nessun invio a finestra nascosta.
      procs: {
        everyMs: 2000,
        hiddenEveryMs: null,
        channel: 'xm:procs',
        run: async () => {
          const out = await src.procs();
          send('xm:alerts', src.alerts());
          return out;
        },
      },
      // Connessioni: ogni 3 s, nessun invio a finestra nascosta.
      conns: {
        everyMs: 3000,
        hiddenEveryMs: null,
        channel: 'xm:conns',
        run: async () => {
          const out = await src.conns();
          send('xm:alerts', src.alerts());
          return out;
        },
      },
      // Sensori: ogni 2 s dall'ultima riga del programma di supporto; nessun invio a finestra nascosta.
      // Il programma resta acceso anche a finestra nascosta: costa pochissimo (una lettura ogni 2 s) e
      // sospenderlo farebbe scattare il controllo del silenzio (10 s) con riavvii inutili.
      sensors: { everyMs: 2000, hiddenEveryMs: null, channel: 'xm:sensors', run: () => src.sensors() },
    },
    send,
  });
  // Dati statici del sistema: una volta a pagina caricata e su richiesta.
  const sendSystem = async () => send('xm:system', await src.perf.static());
  win.webContents.on('did-finish-load', () => { sendSystem().catch(() => {}); });
  // Finestra nascosta: lo scheduler rallenta i giri e le prestazioni leggono solo CPU e memoria (perf.js).
  const setHidden = (v) => {
    if (src.perf && typeof src.perf.setHidden === 'function') src.perf.setHidden(v);
    scheduler.setHidden(v);
  };
  for (const ev of ['hide', 'minimize']) win.on(ev, () => setHidden(true));
  for (const ev of ['show', 'restore']) win.on(ev, () => setHidden(false));
  win.on('closed', () => scheduler.stop());
  scheduler.start();
}

function createWindow(src) {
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
  // Nessuna nuova finestra (window.open, clic centrale, Maiusc+clic): i link ammessi (links.js) vanno al browser.
  webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternal(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  // La pagina resta sempre l'app: un link o un file trascinato non la sostituisce.
  webContents.on('will-navigate', (e) => e.preventDefault());
  webContents.on('will-redirect', (e) => e.preventDefault());
  if (app.isPackaged) {
    webContents.on('before-input-event', (e, input) => { if (isBlockedShortcut(input)) e.preventDefault(); });
  }
  win.loadFile(INDEX_HTML);
  attachScheduler(win, src);
  win.on('page-title-updated', (e) => e.preventDefault());
  return win;
}

// Avvia il programma di supporto dei sensori. XM_LOG_SENSORS=1 scrive nel terminale cosa arriva.
function startSensors(elevator) {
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
  // Privilegi (Windows: `whoami /groups`, poi `net session`) in sottofondo, per non ritardare la finestra.
  isElevated({ elevator }).then((v) => sensors.setElevated(v)).catch(() => {});
  app.on('will-quit', () => sensors.stop());
  return sensors;
}

// Dati finti (XM_FAKE_DATA=1): nessun comando di sistema, nessuna rete, nessun programma di supporto.
// XM_FAKE_PLATFORM=win|mac sceglie la variante; senza, quella del computer.
function startFake() {
  const want = process.env.XM_FAKE_PLATFORM;
  const fake = createFake({ platform: want === 'win' || want === 'mac' ? want : (process.platform === 'win32' ? 'win' : 'mac') });
  // Preferenze a parte: le prove con i dati finti non toccano mai quelle vere.
  const store = createStore(path.join(app.getPath('userData'), 'prefs-fake.json'));
  registerAppIpc({
    procs: { icon: fake.icon },
    elevator: fake.elevator,
    killHandler: (target, opts) => fake.kill(target, opts),
    store,
    platform: fake.platform,
    elevatedFn: fake.elevator.isElevated,
    // Dati finti: nessuna rete, quindi nessun controllo della versione.
    updater: { check: async () => null },
    listsInfo: fake.listsInfo,
  });
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  const src = fakeSources(fake);
  createWindow(src);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(src);
  });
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
    // Dati finti solo in sviluppo: l'app impacchettata li ignora.
    if (!app.isPackaged && process.env.XM_FAKE_DATA === '1') { startFake(); return; }
    const procs = createProcs({ si, run, platform: process.platform, getFileIcon: (p, o) => app.getFileIcon(p, o),
      getThumbnail: (p, size) => nativeImage.createThumbnailFromPath(p, size) });
    const store = createStore(path.join(app.getPath('userData'), 'prefs.json'));
    let sensors = null;
    // «Sblocca tutto»: Windows riavvia l'app come amministratore, Mac avvia il ciclo lsof di root.
    const elevator = createElevator({ run, platform: process.platform, app, store,
      caps: () => (sensors ? sensors.caps() : null) });
    const resume = elevator.consumeResume();
    app.on('before-quit', () => elevator.stop());
    // Connessioni: sul Mac, con «Sblocca tutto» attivo, l'elenco completo scritto da root (null se vecchio).
    const conns = createConns({ run, platform: process.platform, privilegedSource: () => elevator.privilegedLsof() });
    // Chiusura dei processi: lettura fresca prima di ogni chiusura (azzerata a ogni richiesta), poi
    // la catena dei genitori dalla stessa lettura. La pagina chiude solo pid dell'ultimo elenco inviato.
    let snap = null;
    const getProc = async (pid, { fresh = false } = {}) => {
      if (!snap || fresh) snap = new Map((await procs.snapshot()).map((p) => [p.pid, p]));
      return snap.get(pid) || null;
    };
    const killer = createKiller({ run, platform: process.platform, getProc, selfPid: process.pid, selfStart: SELF_START });
    // Ultimi due elenchi inviati: la pagina può avere ancora quello precedente. Un processo uscito nel frattempo
    // arriva così al controllo fresco e risponde «gone»; uno con lo stesso pid ma diverso prende l'elenco nuovo.
    let prevListed = new Map();
    let listed = new Map();
    const hooks = { onProcs: (list) => {
      prevListed = listed;
      listed = new Map(list.map((p) => [p.pid, { path: p.path, startTime: p.startTime }]));
    } };
    const killHandler = createKillHandler({
      killer: { kill: (t, o) => { snap = null; return killer.kill(t, o); } },
      getListed: () => new Map([...prevListed, ...listed]),
    });
    const userAgent = `XtremeMonitor/${app.getVersion()}`;
    // Liste di IP malevoli: all'avvio e poi ogni 12 ore, in sottofondo .
    const lists = createLists({
      fetch: globalThis.fetch,
      dir: path.join(app.getPath('userData'), 'lists'),
      bundledDir: path.join(BUNDLED_DATA, 'lists'),
      userAgent,
    });
    // Avviso di nuova versione: https://xtremepc.it/monitor/version.json, al massimo una volta al giorno.
    const updater = createUpdater({
      fetch: globalThis.fetch,
      currentVersion: app.getVersion(),
      getLastCheck: () => store.get().lastUpdateCheck,
      setLastCheck: (v) => store.set({ lastUpdateCheck: v }),
      getSaved: () => store.get().lastUpdate,
      setSaved: (v) => store.set({ lastUpdate: v }),
      headers: { 'User-Agent': userAgent },
    });
    registerAppIpc({ procs, elevator, killHandler, store, resume, updater, listsInfo: () => lists.info() });
    const refreshLists = () => { lists.refresh().catch(() => {}); };
    refreshLists();
    setInterval(refreshLists, REFRESH_MS).unref();
    // Posizione e proprietario degli IP, offline: i file DB-IP si leggono una volta all'avvio.
    // Se mancano, ipinfo risponde comunque (con valori null).
    const dataDir = BUNDLED_DATA;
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
      // L'app stessa (eseguibile, programmi di supporto, figli partiti dopo di lei) non si accusa da sola: vedi risk.js.
      selfPid: process.pid,
      selfStart: SELF_START,
      selfPaths: buildSelfPaths({ platform: process.platform, env: process.env,
        execPath: process.execPath, resourcesPath: process.resourcesPath }) });
    // Nessun permesso alla pagina (microfono, posizione, notifiche...): non ne serve nessuno.
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    // Sensori dal programma di supporto, avviato una volta per tutta la vita dell'app.
    sensors = startSensors(elevator);
    const src = realSources(procs, conns, enricher, sensors, hooks);
    createWindow(src);
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow(src);
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
