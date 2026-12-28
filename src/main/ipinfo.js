// Posizione e proprietario degli IP, tutto offline (DB-IP Lite, CC BY 4.0: «IP Geolocation by DB-IP»).
// IpInfo = { scope, countryCode, countryName, lat, lon, asn, org, host, listed }. Valori mancanti: null.
const net = require('node:net');

const CACHE_SIZE = 5000;
const REVERSE_TIMEOUT_MS = 1500;
// DNS inverso: un nome trovato vale 1 ora, un null (nessun nome, errore o timeout) 10 minuti.
const HOST_TTL_MS = 60 * 60 * 1000;
const HOST_NULL_TTL_MS = 10 * 60 * 1000;

// Cache LRU minima su Map (l'ordine di inserimento è l'ordine d'uso).
function createLru(max) {
  const map = new Map();
  return {
    get(key) {
      if (!map.has(key)) return undefined;
      const v = map.get(key);
      map.delete(key);
      map.set(key, v);
      return v;
    },
    set(key, value) {
      map.delete(key);
      map.set(key, value);
      if (map.size > max) map.delete(map.keys().next().value);
    },
  };
}

// IPv6 testuale -> 8 gruppi da 16 bit (null se non valido). Accetta la coda IPv4 (::ffff:1.2.3.4).
function parseV6(text) {
  let s = text;
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (tail) {
    const p = tail[1].split('.').map(Number);
    s = s.slice(0, -tail[1].length) + ((p[0] << 8) | p[1]).toString(16) + ':' + ((p[2] << 8) | p[3]).toString(16);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const groups = [...head, ...Array(fill).fill('0'), ...rest].map((g) => parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null;
}

function scopeV4(a, b) {
  if (a === 127) return 'loopback';
  if (a === 10 || a === 0) return 'local';
  if (a === 172 && b >= 16 && b <= 31) return 'local';
  if (a === 192 && b === 168) return 'local';
  if (a === 100 && b >= 64 && b <= 127) return 'local'; // CGNAT 100.64/10
  if (a === 169 && b === 254) return 'local'; // link-local
  if (a >= 224) return 'local'; // multicast, riservati, broadcast
  return 'public';
}

// 'public' | 'local' | 'loopback'. Un indirizzo non valido non va mai sulla mappa: 'local'.
function classifyScope(ip) {
  if (typeof ip !== 'string') return 'local';
  const addr = ip.split('%')[0]; // zona IPv6 (fe80::1%en0)
  const kind = net.isIP(addr);
  if (kind === 4) {
    const p = addr.split('.').map(Number);
    return scopeV4(p[0], p[1]);
  }
  if (kind !== 6) return 'local';
  const g = parseV6(addr);
  if (!g) return 'local';
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return scopeV4(g[6] >> 8, g[6] & 255); // IPv4 mappato
  if (g.slice(0, 7).every((x) => x === 0)) return g[7] === 1 ? 'loopback' : 'local'; // ::1 e ::
  if ((g[0] & 0xfe00) === 0xfc00) return 'local'; // fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80) return 'local'; // fe80::/10
  if ((g[0] & 0xff00) === 0xff00) return 'local'; // multicast
  return 'public';
}

const str = (v) => (typeof v === 'string' && v ? v : null);
const int = (v) => (Number.isInteger(v) ? v : null);

function safeGet(db, ip) {
  try {
    return (db && db.get(ip)) || null;
  } catch {
    return null;
  }
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// countryDb/asnDb: oggetti con get(ip) (Reader di mmdb-lib); centroids: ISO2 -> [lat, lon, nome-it, nome-en];
// reverse: dns.promises.reverse (o equivalente); now: orologio (solo per le prove).
function createIpInfo({ countryDb, asnDb, centroids, reverse, now = Date.now }) {
  const cache = createLru(CACHE_SIZE);
  // ip -> { name, exp }: anche i null, per non ripetere la richiesta prima della scadenza.
  const hosts = createLru(CACHE_SIZE);
  const pending = new Map();
  const fresh = (e) => Boolean(e) && now() < e.exp;

  function lookup(ip) {
    const hit = cache.get(ip);
    if (hit) {
      // Anche un nome scaduto resta visibile finché la nuova richiesta non risponde.
      const h = hosts.get(ip);
      if (h !== undefined && h.name !== null && hit.host !== h.name) hit.host = h.name;
      return hit;
    }
    const info = {
      scope: classifyScope(ip), countryCode: null, countryName: null, lat: null, lon: null,
      asn: null, org: null, host: null, listed: [],
    };
    if (info.scope === 'public') {
      const c = safeGet(countryDb, ip);
      const code = str(c && c.country && c.country.iso_code);
      if (code) {
        const cen = centroids && centroids[code];
        info.countryCode = code;
        info.countryName = str(c.country.names && c.country.names.en) || (cen && str(cen[3])) || null;
        if (cen && Number.isFinite(cen[0]) && Number.isFinite(cen[1])) {
          info.lat = cen[0];
          info.lon = cen[1];
        }
      }
      const a = safeGet(asnDb, ip);
      info.asn = int(a && a.autonomous_system_number);
      info.org = str(a && a.autonomous_system_organization);
      const h = hosts.get(ip);
      if (h && typeof h.name === 'string') info.host = h.name;
    }
    cache.set(ip, info);
    return info;
  }

  // Serve chiedere il nome? Solo per gli IP pubblici senza risposta valida in cache e senza richiesta in corso.
  function needsHost(ip) {
    return classifyScope(ip) === 'public' && !pending.has(ip) && !fresh(hosts.get(ip));
  }

  // DNS inverso: mai bloccante (timeout 1500 ms -> null), con cache a scadenza e una sola richiesta per IP.
  function host(ip) {
    if (classifyScope(ip) !== 'public') return Promise.resolve(null);
    const known = hosts.get(ip);
    if (fresh(known)) return Promise.resolve(known.name);
    if (pending.has(ip)) return pending.get(ip);
    const task = withTimeout(
      Promise.resolve().then(() => reverse(ip)).then((names) => str(Array.isArray(names) ? names[0] : names), () => null),
      REVERSE_TIMEOUT_MS,
    ).then((name) => {
      hosts.set(ip, { name, exp: now() + (name ? HOST_TTL_MS : HOST_NULL_TTL_MS) });
      const cached = cache.get(ip);
      if (cached && name) cached.host = name;
      return name;
    }).finally(() => pending.delete(ip));
    pending.set(ip, task);
    return task;
  }

  return { lookup, host, needsHost };
}

module.exports = { classifyScope, createIpInfo, parseV6 };
