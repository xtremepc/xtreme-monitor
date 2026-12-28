const fs = require('node:fs');
const path = require('node:path');
const { VIEWS, sanitizeResume } = require('./resume');
const { sanitizeSaved } = require('./updates');

const DEFAULTS = {
  language: null,
  lastView: 'overview',
  resumeAfterElevate: null,
  lastUpdateCheck: 0,
  lastUpdate: null, // ultimo avviso di nuova versione { version, url } (updates.js)
};

// Rende valide le preferenze: scarta i campi di tipo sbagliato.
function sanitize(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  return {
    language: p.language === 'it' || p.language === 'en' ? p.language : null,
    lastView: VIEWS.includes(p.lastView) ? p.lastView : DEFAULTS.lastView,
    resumeAfterElevate: sanitizeResume(p.resumeAfterElevate),
    lastUpdateCheck: Number.isFinite(p.lastUpdateCheck) ? p.lastUpdateCheck : 0,
    lastUpdate: sanitizeSaved(p.lastUpdate),
  };
}

function load(filePath) {
  let text;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch {
    return sanitize(null);
  }
  try {
    return sanitize(JSON.parse(text));
  } catch {
    try { fs.writeFileSync(`${filePath}.bak`, text); } catch { /* copia best effort */ }
    return sanitize(null);
  }
}

// Scrittura atomica: file temporaneo + rename.
function save(filePath, prefs) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(prefs, null, 2));
  fs.renameSync(tmp, filePath);
}

function createStore(filePath) {
  let prefs = load(filePath);
  return {
    get: () => structuredClone(prefs),
    set(patch) {
      prefs = sanitize({ ...prefs, ...patch });
      save(filePath, prefs);
      return structuredClone(prefs);
    },
  };
}

module.exports = { createStore, DEFAULTS, VIEWS };
