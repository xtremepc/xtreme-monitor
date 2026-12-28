// Indirizzi e download degli archivi DB-IP Lite. DB-IP pubblica il file del mese nei primi giorni del
// mese stesso: finché manca risponde 404, quindi si prova il mese corrente e poi quello precedente.
import zlib from 'node:zlib';

// «2026-12» dal mese UTC della data.
export function ym(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

// Mesi da provare, nell'ordine: corrente, poi precedente (gennaio → dicembre dell'anno prima).
export function dbipMonths(now) {
  const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return [ym(now), ym(prev)];
}

export function dbipUrl(kind, month) {
  return `https://download.db-ip.com/free/dbip-${kind}-lite-${month}.mmdb.gz`;
}

// Il download serve se il file manca, non si apre o è di un mese diverso da quello corrente
// (anche il precedente preso a inizio mese: alla prossima build si riprova il mese nuovo).
export function needsDownload({ fileOk, month, now }) {
  return !(fileOk && month === ym(now));
}

// Scarica e decomprime l'archivio `kind` (country | asn) → { buf, month }. Un 404 passa al mese dopo; ogni altro errore HTTP
// ferma tutto (meglio fallire che costruire un pacchetto senza dati).
export async function downloadDbip(kind, { fetch = globalThis.fetch, now = new Date(), log = console.log } = {}) {
  for (const month of dbipMonths(now)) {
    const url = dbipUrl(kind, month);
    const res = await fetch(url);
    if (res.status === 404) { log(`non ancora pubblicato: ${url}`); continue; }
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    log(`scaricato ${url}`);
    return { buf: zlib.gunzipSync(Buffer.from(await res.arrayBuffer())), month };
  }
  throw new Error(`archivio ${kind} non trovato (mese corrente e precedente)`);
}
