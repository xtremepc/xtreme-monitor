const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR_NAME = 'XtremeMonitor-dati';

// Prova davvero a scrivere: crea la cartella, scrive e cancella un file.
function isWritable(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.scrittura-${process.pid}`);
    fs.writeFileSync(probe, '');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

// XM_USER_DATA (solo per i test) vince su tutto, ma solo nell'app non impacchettata: nel pacchetto si ignora.
// Windows impacchettato: cartella dati accanto all'exe (portable singolo: accanto all'exe originale).
// Se non scrivibile, in sviluppo o su Mac: cartella dati standard dell'app.
function resolveDataDir({
  platform, isPackaged, env, execPath, defaultUserData, isWritable: canWrite = isWritable,
}) {
  if (env.XM_USER_DATA && !isPackaged) return env.XM_USER_DATA;
  if (platform !== 'win32' || !isPackaged) return defaultUserData;
  const p = path.win32;
  const base = env.PORTABLE_EXECUTABLE_DIR || p.dirname(execPath);
  const dir = p.join(base, DATA_DIR_NAME);
  return canWrite(dir) ? dir : defaultUserData;
}

// Dati inclusi (archivi DB-IP, liste, centri dei paesi): nel pacchetto stanno fuori da app.asar, in
// `resourcesPath/data` (extraResources di electron-builder.yml); in sviluppo in `data/` del progetto.
function resolveBundledData({ isPackaged, resourcesPath, appRoot }) {
  return isPackaged ? path.join(resourcesPath, 'data') : path.join(appRoot, 'data');
}

module.exports = { resolveDataDir, resolveBundledData, isWritable, DATA_DIR_NAME };
