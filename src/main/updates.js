// Controllo delle nuove versioni (come la radio): un piccolo file sul sito, al massimo una volta al giorno.
// Il certificato del sito copre solo xtremepc.it: con www l'HTTPS non funziona.
const VERSION_URL = 'https://xtremepc.it/monitor/version.json';
const SITE_ORIGIN = 'https://xtremepc.it';
const DEFAULT_PAGE = 'https://xtremepc.it/download#xtreme-monitor';
const DAY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 5000;

function parse(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version ?? ''));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

// Versioni x.y.z, confronto numero per numero ("0.10.0" è più nuova di "0.9.0").
function isNewer(remote, local) {
  const a = parse(remote);
  const b = parse(local);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

const MAX_BYTES = 4096; // version.json è di poche righe: una risposta più grande non è lui

// Solo pagine https del sito (stessa origine: niente «xtremepc.it.altro.com»).
function isSitePage(url) {
  try {
    return typeof url === 'string' && new URL(url).origin === SITE_ORIGIN;
  } catch {
    return false;
  }
}
const sitePage = (url) => (isSitePage(url) ? url : DEFAULT_PAGE);

// Avviso salvato nelle preferenze: { version x.y.z, url del sito } oppure null (usato anche da store.js).
function sanitizeSaved(v) {
  if (!v || typeof v !== 'object' || !parse(v.version) || !isSitePage(v.url)) return null;
  return { version: v.version, url: v.url };
}

// null = niente da dire (controllato da poco, offline o risposta non valida).
// onChecked scatta solo dopo una risposta valida: così un errore non "consuma" il giorno.
// Un ultimo controllo nel futuro (orologio spostato indietro) non blocca: si controlla.
// Niente redirect, risposta letta come testo e scartata oltre 4 KB.
// offline (dati finti, test di fumo): nessuna richiesta.
async function checkUpdate({
  fetch: doFetch = globalThis.fetch, currentVersion, lastCheck = 0, now = Date.now(), onChecked, url = VERSION_URL,
  offline = false, headers = undefined, timeoutMs = TIMEOUT_MS,
}) {
  if (offline) return null;
  if (lastCheck <= now && now - lastCheck < DAY_MS) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await doFetch(url, { signal: ctrl.signal, headers, redirect: 'error' });
    if (!res || !res.ok) return null;
    if (typeof res.url === 'string' && res.url && !res.url.startsWith(`${SITE_ORIGIN}/`)) return null;
    const text = await res.text();
    if (typeof text !== 'string' || text.length > MAX_BYTES) return null;
    const json = JSON.parse(text);
    if (!json || typeof json !== 'object' || !parse(json.version)) return null;
    onChecked?.();
    return { available: isNewer(json.version, currentVersion), version: json.version, url: sitePage(json.url) };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Per l'IPC: all'avvio e poi ogni poche ore la pagina chiede; la rete si usa al massimo una volta al giorno.
// L'ultima risposta positiva resta nelle preferenze (getSaved/setSaved): l'avviso si vede anche ai nuovi avvii
// finché un controllo valido non dice altro (o finché quella versione non è installata).
function createUpdater({
  fetch, currentVersion, getLastCheck, setLastCheck, getSaved = () => null, setSaved = () => {},
  now = Date.now, offline = false, headers,
}) {
  return {
    async check() {
      const at = now();
      const r = await checkUpdate({
        fetch, currentVersion, lastCheck: getLastCheck(), now: at, offline, headers,
        onChecked: () => setLastCheck(at),
      });
      if (r) {
        setSaved(r.available ? { version: r.version, url: r.url } : null);
        return r;
      }
      const saved = sanitizeSaved(getSaved());
      return saved && isNewer(saved.version, currentVersion) ? { available: true, ...saved } : null;
    },
  };
}

module.exports = { isNewer, checkUpdate, createUpdater, sanitizeSaved, VERSION_URL, DEFAULT_PAGE };
