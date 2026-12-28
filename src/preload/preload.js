// Il preload è in sandbox: può richiedere solo 'electron'.
const { contextBridge, ipcRenderer } = require('electron');

const call = (name, ...args) => ipcRenderer.invoke(`xm:${name}`, ...args);

// La pagina vede solo window.xm. I task successivi aggiungono qui i metodi.
contextBridge.exposeInMainWorld('xm', {
  store: {
    get: () => call('store:get'),
    set: (patch) => call('store:set', patch),
  },
  app: {
    info: () => call('app:info'),
    // «Sblocca tutto»: opts.view = sezione da riprendere dopo il riavvio (Windows).
    elevate: (opts) => call('app:elevate', opts),
    elevation: () => call('app:elevation'),
    pawnioPage: () => call('app:pawnioPage'),
  },
  update: {
    // Avviso di nuova versione: { available, version, url } oppure null.
    check: () => call('update:check'),
  },
  lists: {
    info: () => call('lists:info'),
  },
  procs: {
    icon: (path) => call('procs:icon', path),
    // target: { pid, path, startTime } dall'ultimo elenco; opts: { force, admin }.
    kill: (target, opts) => call('procs:kill', target, opts),
  },
  openExternal: (url) => call('openExternal', url),
  // Eventi dal processo principale; restituisce la funzione per annullare l'iscrizione.
  on: (channel, cb) => {
    if (typeof channel !== 'string' || typeof cb !== 'function') return () => {};
    const name = `xm:${channel}`;
    const listener = (_event, ...args) => cb(...args);
    ipcRenderer.on(name, listener);
    return () => ipcRenderer.removeListener(name, listener);
  },
});
