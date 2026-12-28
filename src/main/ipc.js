const path = require('node:path');
const { app, ipcMain, shell } = require('electron');
const { createStore } = require('./store');
const { run } = require('./run');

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
// Mac: false finché non è attivo l'lsof privilegiato.
async function isElevated() {
  if (process.platform !== 'win32') return false;
  const r = await run('net', ['session']);
  return r.ok && r.code === 0;
}

function registerAppIpc({ procs } = {}) {
  const store = createStore(path.join(app.getPath('userData'), 'prefs.json'));
  registerIpc({
    'store:get': () => store.get(),
    'store:set': (patch) => store.set(patch && typeof patch === 'object' ? patch : {}),
    'app:info': async () => ({
      version: app.getVersion(),
      locale: app.getLocale(),
      platform: process.platform,
      elevated: await isElevated(),
    }),
    'procs:icon': (p) => (procs && typeof p === 'string' ? procs.icon(p) : null),
    openExternal: async (url) => {
      if (typeof url !== 'string' || !isHttps(url)) return false;
      await shell.openExternal(url);
      return true;
    },
  });
}

module.exports = { registerIpc, registerAppIpc, isHttps, isElevated };
