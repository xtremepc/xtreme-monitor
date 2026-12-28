const path = require('node:path');
const { app, ipcMain, shell } = require('electron');
const { createStore, VIEWS } = require('./store');
const { sanitizeFilters } = require('./resume');
const { PAWNIO_PAGE } = require('./elevate');
const { run } = require('./run');
const { isAllowedExternal } = require('./links');

// Lega ogni funzione al canale `xm:<nome>`.
function registerIpc(handlers) {
  for (const [name, fn] of Object.entries(handlers)) {
    ipcMain.handle(`xm:${name}`, (_event, ...args) => fn(...args));
  }
}

function isHttps(url) {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

// Windows: `net session` riesce (codice 0) solo con i privilegi di amministratore.
// Mac: vero solo mentre il ciclo lsof di root (elevate.js) fornisce dati freschi.
async function isElevated({ elevator = null } = {}) {
  if (process.platform === 'darwin') return Boolean(elevator && elevator.status().elevated);
  if (process.platform !== 'win32') return false;
  const r = await run('net', ['session']);
  return r.ok && r.code === 0;
}

// procs: elenco processi; elevator: «Sblocca tutto» (elevate.js); killHandler: chiusura già validata
// (kill.js, createKillHandler); store: preferenze condivise con l'elevatore.
// updater: avviso di nuova versione (updates.js); listsInfo: date e stato delle liste di IP (lists.js).
// platform e elevatedFn: solo per i dati finti (fake.js), che imitano Windows o Mac su qualsiasi computer.
function registerAppIpc({ procs, elevator = null, killHandler = null, store = null, resume = null,
  platform = process.platform, elevatedFn = null, updater = null, listsInfo = null } = {}) {
  const prefs = store || createStore(path.join(app.getPath('userData'), 'prefs.json'));
  const elevated = () => (elevatedFn ? elevatedFn() : isElevated({ elevator }));
  registerIpc({
    'store:get': () => prefs.get(),
    'store:set': (patch) => prefs.set(patch && typeof patch === 'object' ? patch : {}),
    'app:info': async () => ({
      version: app.getVersion(),
      locale: app.getLocale(),
      // Paese delle impostazioni di sistema (per «Questo PC» sulla mappa): nessuna richiesta in rete.
      region: app.getLocaleCountryCode() || null,
      platform,
      elevated: await elevated(),
      // Sezione da riprendere dopo il riavvio come amministratore (una volta sola), o null.
      resume,
    }),
    'procs:icon': (p) => (procs && typeof p === 'string' ? procs.icon(p) : null),
    'procs:kill': (target, opts) => (killHandler ? killHandler(target, opts) : { ok: false, reason: 'failed' }),
    'app:elevate': (opts) => {
      if (!elevator) return { ok: false, reason: 'failed' };
      const view = opts && typeof opts === 'object' && VIEWS.includes(opts.view) ? opts.view : undefined;
      // Filtri della sezione (ricerca, ordinamento...): solo campi noti e validi, poi di nuovo nell'elevatore.
      const filters = view ? sanitizeFilters(view, opts.filters) : {};
      return elevator.elevate({ view, filters });
    },
    'app:elevation': async () => ({
      platform,
      elevated: await elevated(),
      ...(elevator ? { active: elevator.status().active } : { active: false }),
    }),
    // Nuova versione: { available, version, url } oppure null (offline, già controllato oggi, risposta non valida).
    'update:check': async () => {
      if (!updater) return null;
      try { return await updater.check(); } catch { return null; }
    },
    // Liste di IP: nome, data dell'ultimo aggiornamento, numero di voci, provenienza (per la finestra Informazioni).
    'lists:info': () => {
      if (!listsInfo) return [];
      try { return listsInfo(); } catch { return []; }
    },
    'app:pawnioPage': () => (elevator ? elevator.pawnio() : { installed: false, page: PAWNIO_PAGE }),
    openExternal: async (url) => {
      // Solo https verso i siti ammessi (links.js).
      if (!isAllowedExternal(url)) return false;
      await shell.openExternal(url);
      return true;
    },
  });
}

module.exports = { registerIpc, registerAppIpc, isHttps, isElevated };
