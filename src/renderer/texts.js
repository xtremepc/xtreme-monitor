// Testi costruiti dai dati: motivi di rischio, esiti della chiusura, motivi dei sensori, nomi dei paesi.
// Le chiavi dinamiche sono elencate qui (textKeys) perché il test delle traduzioni le controlli tutte.
import centroids from '../../data/centroids.json';

// Codici dei motivi di src/main/risk.js (il test verifica che siano tutti qui).
export const REASON_CODES = [
  'listed_ip', 'fake_system_name', 'unsigned_temp_internet', 'remote_access_active',
  'unsigned_internet', 'suspicious_port', 'tor_exit', 'public_listener_user_dir',
];
// Esiti di xm.procs.kill (src/main/kill.js).
export const KILL_REASONS = ['protected', 'gone', 'changed', 'needs_admin', 'failed', 'cancelled', 'invalid', 'needs_force', 'still_running'];
// Motivi per cui un sensore manca (src/main/sensors.js).
export const SENSOR_WHY = ['needs_admin', 'needs_pawnio', 'not_exposed', 'helper_unavailable'];
// Cosa manca (SensorSnap.missing[].what).
export const SENSOR_WHAT = ['cpu.temp', 'cpu.power', 'cpu.clocks', 'gpu', 'gpu.load', 'gpu.temp', 'gpu.power', 'fans', 'disks.health', 'sensors'];
export const FOLDERS = ['temp', 'downloads'];
export const LEVELS = ['ok', 'warn', 'bad'];
// Contatori con singolare e plurale: chiave.one / chiave.other.
export const PLURALS = ['count.conns', 'count.procs', 'count.countries', 'count.alerts', 'perf.cores.n', 'perf.net.idle'];
// Gruppi dei sensori in Prestazioni (views/performance.js), più le ventole.
export const SENSOR_GROUP_KEYS = ['cpu', 'gpu', 'storage', 'motherboard', 'battery', 'other', 'fans'];
// Stati delle connessioni (src/main/conns: netstat.js e lsof.js).
export const CONN_STATES = ['established', 'listen', 'time_wait', 'close_wait', 'syn_sent', 'other', 'unknown'];
// Esiti della firma (src/main/signature.js) + «in corso» quando non è ancora arrivata.
export const SIGN_STATES = ['signed', 'signed.anon', 'unsigned', 'unknown', 'pending'];

export function textKeys() {
  return [
    ...REASON_CODES.flatMap((c) => [`reason.${c}`, `reason.${c}.help`]),
    'reason.remote_access_active.anywhere', 'reason.unknown', 'reason.listed_ip.help_trusted',
    ...FOLDERS.map((f) => `folder.place.${f}`),
    ...KILL_REASONS.map((r) => `kill.${r}`),
    ...SENSOR_WHY.map((w) => `why.${w}`),
    ...SENSOR_WHAT.map((w) => `what.${w}`),
    ...FOLDERS.map((f) => `folder.${f}`),
    ...LEVELS.map((l) => `level.${l}`),
    ...PLURALS.flatMap((k) => [`${k}.one`, `${k}.other`]),
    ...CONN_STATES.map((s) => `state.${s}`),
    ...SIGN_STATES.map((s) => `sign.${s}`),
    ...SENSOR_GROUP_KEYS.map((g) => `group.${g}`),
    // Finestra Informazioni (views/dialogs.js): descrizioni e licenze scritte nelle tabelle.
    'about.tp.electron', 'about.tp.si', 'about.tp.mmdb', 'about.tp.lhm', 'about.tp.archivo', 'about.tp.dbip', 'about.tp.atlas',
    'about.lic.pd.atlas', 'about.lic.terms', 'about.lic.public', 'about.source',
    'about.list.ipsum', 'about.list.spamhaus', 'about.list.tor', 'about.list.feodo',
    // Prestazioni: chiavi scelte con un'espressione (views/performance.js).
    'perf.disk.mac.system', 'perf.disk.mac.data', 'perf.battery.charging', 'perf.battery.discharging',
  ];
}

// Nomi brevi dove quello ufficiale è troppo lungo per la mappa.
const SHORT_NAMES = { HK: ['Hong Kong', 'Hong Kong'], MO: ['Macao', 'Macao'] };

// Nome del paese nella lingua attiva, dal codice ISO (centroids.json: [lat, lon, it, en]).
export function countryName(code, lang) {
  if (SHORT_NAMES[code]) return SHORT_NAMES[code][lang === 'en' ? 1 : 0];
  const c = code && centroids[code];
  if (!c) return code || '';
  return lang === 'en' ? c[3] : c[2];
}

export function centroidOf(code) {
  const c = code && centroids[code];
  return c ? { lat: c[0], lon: c[1] } : null;
}

// Contatore localizzato: tn(t, 'count.conns', 3, fmt) → «3 connessioni».
export function tn(t, key, n, fmt = String) {
  return t(`${key}.${n === 1 ? 'one' : 'other'}`, { n: fmt(n) });
}

export const levelKey = (level) => `level.${LEVELS[level] || 'ok'}`;

export const stateKey = (state) => `state.${CONN_STATES.includes(state) ? state : 'unknown'}`;

// Firma in una frase: «Firmato da Google LLC», «Non firmato»...
export function signText(t, sign) {
  if (!sign) return t('sign.pending');
  if (sign.status === 'signed') return sign.publisher ? t('sign.signed', { publisher: sign.publisher }) : t('sign.signed.anon');
  if (sign.status === 'unsigned') return t('sign.unsigned');
  return t('sign.unknown');
}

// Frase di un motivo. extra.country: paese delle connessioni del processo (per il controllo remoto).
export function reasonText(t, reason, { lang = 'it', country = null } = {}) {
  if (!reason || !REASON_CODES.includes(reason.code)) return t('reason.unknown');
  const p = reason.params || {};
  switch (reason.code) {
    case 'unsigned_temp_internet':
      return t('reason.unsigned_temp_internet', { folder: t(FOLDERS.includes(p.folder) ? `folder.${p.folder}` : 'folder.temp') });
    case 'remote_access_active':
      return country ? t('reason.remote_access_active', { country }) : t('reason.remote_access_active.anywhere');
    case 'fake_system_name':
      return t('reason.fake_system_name', { name: p.name || '' });
    case 'suspicious_port':
      return t('reason.suspicious_port', { port: p.port ?? '', ip: p.ip || '', country: countryName(p.countryCode, lang) });
    case 'public_listener_user_dir':
      return t('reason.public_listener_user_dir', { port: p.port ?? '' });
    default:
      return t(`reason.${reason.code}`);
  }
}

// Consiglio di un motivo. extra.sign: firma del programma (per listed_ip con un editore fidato,
// per esempio un browser, il problema è il sito e non il programma).
export function reasonHelp(t, reason, { sign = null } = {}) {
  if (!reason || !REASON_CODES.includes(reason.code)) return '';
  const p = reason.params || {};
  if (reason.code === 'listed_ip' && sign && sign.status === 'signed' && sign.trusted === true) {
    return t('reason.listed_ip.help_trusted');
  }
  if (reason.code === 'unsigned_temp_internet') {
    return t('reason.unsigned_temp_internet.help', { place: t(`folder.place.${FOLDERS.includes(p.folder) ? p.folder : 'temp'}`) });
  }
  return t(`reason.${reason.code}.help`);
}

// Frase breve di un avviso: i primi due motivi diversi, uniti.
export function alertSummary(t, alert, opts) {
  const seen = new Set();
  const parts = [];
  // Ordine delle frasi: quello di REASON_CODES (prima la prova esterna, poi il resto).
  const ordered = [...(alert.reasons || [])].sort((a, b) => REASON_CODES.indexOf(a.code) - REASON_CODES.indexOf(b.code));
  for (const r of ordered) {
    if (seen.has(r.code)) continue;
    seen.add(r.code);
    parts.push(reasonText(t, r, opts));
    if (parts.length === 2) break;
  }
  return parts.join(' ');
}
