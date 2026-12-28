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
  },
  procs: {
    icon: (path) => call('procs:icon', path),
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
