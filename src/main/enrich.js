// Collega processi, connessioni, firme, liste e rischio: produce i dati per xm:procs, xm:conns, xm:alerts.
// Le firme si controllano in sottofondo (mai nel giro del timer); finché non ci sono, sign è null.
const { assess, connKey } = require('./risk');

const RETRY_UNKNOWN_MS = 5 * 60 * 1000;

// ipinfo/lists: oggetti con lookup(ip) e match(ip). Gli oggetti della cache di ipinfo non si toccano: si copia.
function createEnricher({ ipinfo, lists, signature, platform, env, selfPid = null, selfDir = null, now = Date.now }) {
  let procsRaw = [];   // processi con conns già applicate (senza sign né risk)
  let connsRaw = [];
  let last = { byPid: new Map(), byConn: new Map(), alerts: [] };
  const asked = new Map(); // percorso -> istante dell'ultima richiesta di firma

  function lookupIp(addr) {
    const base = ipinfo.lookup(addr);
    // Solo gli indirizzi pubblici si confrontano con le liste.
    const listed = base && base.scope === 'public' ? lists.match(addr) : [];
    return { ...base, listed };
  }

  function requestSignatures(procs) {
    const t = now();
    for (const p of procs) {
      if (!p.path) continue;
      const at = asked.get(p.path);
      const known = signature.peek(p.path);
      if (at !== undefined && !(known && known.status === 'unknown' && t - at >= RETRY_UNKNOWN_MS)) continue;
      asked.set(p.path, t);
      signature.check(p.path).catch(() => {});
    }
  }

  function recompute() {
    const procs = procsRaw.map((p) => ({ ...p, sign: p.path ? signature.peek(p.path) : null }));
    const cache = new Map();
    const lookup = (addr) => {
      if (!cache.has(addr)) cache.set(addr, lookupIp(addr));
      return cache.get(addr);
    };
    last = assess({ procs, conns: connsRaw, ipinfo: { lookup }, platform, env, selfPid, selfDir });
    return { procs, lookup };
  }

  return {
    // Giro dei processi: elenco già con conns; restituisce ProcInfo con sign e risk.
    onProcs(list) {
      procsRaw = list;
      requestSignatures(list);
      const { procs } = recompute();
      return procs.map((p) => ({ ...p, risk: last.byPid.get(p.pid) || { level: 0, reasons: [] } }));
    },
    // Giro delle connessioni: restituisce [{ ...Connection, ip, risk }].
    onConns(list) {
      connsRaw = list;
      const { lookup } = recompute();
      return list.map((c) => ({
        ...c,
        ip: c.remoteAddr ? lookup(c.remoteAddr) : null,
        risk: last.byConn.get(connKey(c)) || { level: 0, reasons: [] },
      }));
    },
    alerts: () => last.alerts,
  };
}

module.exports = { createEnricher };
