// Formati per la pagina: byte, velocità, percentuali, temperature. Valori mancanti → t('na').
// La lingua e la funzione t si impostano una volta con setFormatLocale (dopo la scelta della lingua).

let current = { lang: 'it', t: (k) => k };

export function setFormatLocale(lang, t) {
  current = { lang: lang === 'en' ? 'en' : 'it', t: typeof t === 'function' ? t : current.t };
}

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const nf = new Map(); // cache dei NumberFormat: crearli a ogni secondo costa
function num(v, lang, digits, minDigits = 0) {
  const key = `${lang}|${digits}|${minDigits}`;
  if (!nf.has(key)) nf.set(key, new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'it-IT', { maximumFractionDigits: digits, minimumFractionDigits: minDigits }));
  return nf.get(key).format(v);
}

// Byte in base 1024: sotto 10 sempre una cifra decimale (1,5 KB · 2,0 MB/s: la larghezza non salta),
// tra 10 e 100 al massimo una (16 GB · 12,5 MB), sopra nessuna (310 KB).
export function fmtBytesParts(bytes, lang = current.lang) {
  if (!isNum(bytes)) return null;
  let v = Math.max(0, bytes);
  let i = 0;
  while (v >= 1024 && i < UNITS.length - 1) { v /= 1024; i++; }
  const digits = i === 0 || v >= 100 ? 0 : 1;
  const minDigits = i > 0 && v < 10 ? 1 : 0;
  return { num: num(v, lang, digits, minDigits), unit: UNITS[i] };
}

export function fmtBytes(bytes, lang = current.lang) {
  const p = fmtBytesParts(bytes, lang);
  return p ? `${p.num} ${p.unit}` : current.t('na');
}

export function fmtRate(bytesPerSec, lang = current.lang) {
  const p = fmtBytesParts(bytesPerSec, lang);
  return p ? `${p.num} ${p.unit}/s` : current.t('na');
}

export function fmtPct(pct) {
  return isNum(pct) ? `${Math.round(pct)}%` : current.t('na');
}

export function fmtTemp(c) {
  return isNum(c) ? `${Math.round(c)} °C` : current.t('na');
}

// Numero localizzato semplice (contatori: 1.234 connessioni).
export function fmtCount(n, lang = current.lang) {
  return isNum(n) ? num(n, lang, 0) : current.t('na');
}
