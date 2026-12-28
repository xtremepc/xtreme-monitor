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

// Solo pagine https del sito (stessa origine: niente «xtremepc.it.altro.com»).
function sitePage(url) {
  try {
    return typeof url === 'string' && new URL(url).origin === SITE_ORIGIN ? url : DEFAULT_PAGE;
  } catch {
    return DEFAULT_PAGE;
  }
}

// null = niente da dire (controllato da poco, offline o risposta non valida).
// onChecked scatta solo dopo una risposta valida: così un errore non "consuma" il giorno.
// offline (dati finti, test di fumo): nessuna richiesta.
async function checkUpdate({
  fetch: doFetch = globalThis.fetch, currentVersion, lastCheck = 0, now = Date.now(), onChecked, url = VERSION_URL,
  offline = false, headers = undefined,
}) {
  if (offline || now - lastCheck < DAY_MS) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await doFetch(url, { signal: ctrl.signal, headers });
    if (!res || !res.ok) return null;
    const json = await res.json();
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
// L'ultima risposta valida resta in memoria, così l'avviso non sparisce ai controlli successivi.
function createUpdater({ fetch, currentVersion, getLastCheck, setLastCheck, now = Date.now, offline = false, headers }) {
  let last = null;
  return {
    async check() {
      const at = now();
      const r = await checkUpdate({
        fetch, currentVersion, lastCheck: getLastCheck(), now: at, offline, headers,
        onChecked: () => setLastCheck(at),
      });
      if (r) last = r;
      return last;
    },
  };
}

module.exports = { isNewer, checkUpdate, createUpdater, VERSION_URL, DEFAULT_PAGE };
