const { splitEndpoint, isUnspecified } = require('./endpoint');

const LSOF_STATES = {
  LISTEN: 'listen',
  ESTABLISHED: 'established',
  TIME_WAIT: 'time_wait',
  CLOSE_WAIT: 'close_wait',
  SYN_SENT: 'syn_sent',
};

function build(cur, pid) {
  if (!cur.name || pid === null) return null;
  const [l, r] = cur.name.split('->');
  const local = splitEndpoint(l);
  if (!local) return null;
  const remote = r ? splitEndpoint(r) : null;
  const proto = String(cur.proto || '').toLowerCase();
  if (proto !== 'tcp' && proto !== 'udp') return null;
  const family = cur.type === 'IPv6' ? 6 : cur.type === 'IPv4' ? 4 : local.family;
  // Bind su tutte le interfacce: lsof scrive "*", qui diventa l'indirizzo non specificato della famiglia.
  const localAddr = local.addr === '*' ? (family === 6 ? '::' : '0.0.0.0') : local.addr;
  const noRemote = !remote || isUnspecified(remote.addr);
  let state = 'other';
  if (proto === 'tcp') state = cur.tcpState ? (LSOF_STATES[cur.tcpState] || 'other') : 'unknown';
  return {
    proto,
    family,
    localAddr,
    localPort: local.port === null ? 0 : local.port,
    remoteAddr: noRemote ? null : remote.addr,
    remotePort: noRemote ? null : remote.port,
    state,
    pid,
  };
}

// Parser di `lsof -nP -i -F pcnPtT`. Ogni riga è un campo (primo carattere = tipo, il resto = valore):
// p = pid (apre un gruppo di processo), c = comando, t = IPv4/IPv6, P = TCP/UDP,
// n = "locale->remoto" oppure solo "locale", T = info TCP (interessa TST=stato).
// Senza il campo f non c'è un delimitatore esplicito tra due connessioni dello stesso processo:
// ne inizia una nuova quando arriva un campo già presente nella corrente.
function parseLsof(text) {
  const out = [];
  let pid = null;
  let cur = {};
  const flush = () => {
    const c = build(cur, pid);
    if (c) out.push(c);
    cur = {};
  };
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line) continue;
    const k = line[0];
    const v = line.slice(1);
    if (k === 'p') {
      flush();
      pid = /^\d+$/.test(v) ? Number(v) : null;
    } else if (k === 'f') {
      flush();
    } else if (k === 't' || k === 'P' || k === 'n') {
      const key = k === 't' ? 'type' : k === 'P' ? 'proto' : 'name';
      if (cur[key] !== undefined) flush();
      cur[key] = v;
    } else if (k === 'T') {
      const m = /^ST=(.+)$/.exec(v);
      if (m) cur.tcpState = m[1];
    }
  }
  flush();
  return out;
}

module.exports = { parseLsof };
