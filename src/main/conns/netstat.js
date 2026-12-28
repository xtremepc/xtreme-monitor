const { splitEndpoint, isUnspecified } = require('./endpoint');

// Stati TCP di netstat -ano nelle lingue di Windows. La chiave è il testo in maiuscolo senza
// tutto ciò che non è A-Z o cifra (spazi, underscore, lettere accentate o rovinate dalla codepage OEM):
// "ABHÖREN" e "ABH?REN" diventano entrambi "ABHREN".
// Le parole non italiane/inglesi/tedesche non sono verificate su un sistema reale: ciò che non
// corrisponde diventa 'unknown', mai un errore.
const STATES = {
  listen: ['LISTENING', 'INASCOLTO', 'ABHREN', 'COUTE', 'ESCUCHANDO', 'OUVINDO'],
  established: ['ESTABLISHED', 'STABILITO', 'STABILITA', 'HERGESTELLT', 'TABLIE', 'ETABLIE', 'ESTABLECIDO', 'ESTABELECIDA', 'ESTABELECIDO'],
  time_wait: ['TIMEWAIT', 'TEMPODIATTESA', 'WARTEND', 'ATTENTE', 'TIEMPODEESPERA', 'ESPERA', 'TEMPODEESPERA'],
  close_wait: ['CLOSEWAIT', 'CHIUSURAINATTESA', 'SCHLIESSENWARTEN', 'FERMETUREATTENTE', 'CIERREESPERA', 'ESPERACIERRE', 'FECHANDOESPERA'],
  syn_sent: ['SYNSENT', 'SYNINVIATO', 'SYNGESENDET', 'SYNENVOYE', 'SYNENVIADO'],
  other: ['SYNRECEIVED', 'SYNRCVD', 'SYNRICEVUTO', 'SYNEMPFANGEN', 'FINWAIT1', 'FINWAIT2', 'LASTACK', 'CLOSING', 'CLOSED', 'DELETETCB'],
};
const STATE_MAP = new Map();
for (const [state, words] of Object.entries(STATES)) for (const w of words) STATE_MAP.set(w, state);

function normalizeState(text) {
  const key = String(text || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return STATE_MAP.get(key) || 'unknown';
}

// Parser di `netstat -ano`. Le righe di connessione iniziano con TCP/UDP (anche TCPv6, UDPv6);
// intestazioni, titoli e righe vuote non corrispondono e si saltano.
// TCP: proto locale remoto STATO PID (lo stato può avere spazi: "IN ASCOLTO", "TEMPO DI ATTESA").
// UDP: proto locale remoto PID (nessuna colonna di stato: state 'other').
function parseNetstat(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const t = line.trim().split(/\s+/);
    if (t.length < 4) continue;
    const m = /^(TCP|UDP)(V6)?$/i.exec(t[0]);
    if (!m) continue;
    const proto = m[1].toLowerCase();
    const pid = /^\d+$/.test(t[t.length - 1]) ? Number(t[t.length - 1]) : null;
    const local = splitEndpoint(t[1]);
    const remote = splitEndpoint(t[2]);
    if (!local || local.port === null || pid === null) continue;
    let state = 'other';
    if (proto === 'tcp') {
      if (t.length < 5) continue;
      state = normalizeState(t.slice(3, -1).join(' '));
    }
    const noRemote = !remote || isUnspecified(remote.addr);
    out.push({
      proto,
      family: local.family,
      localAddr: local.addr,
      localPort: local.port,
      remoteAddr: noRemote ? null : remote.addr,
      remotePort: noRemote ? null : remote.port,
      state,
      pid,
    });
  }
  return out;
}

module.exports = { parseNetstat, normalizeState };
