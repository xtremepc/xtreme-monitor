// Ripresa dopo «Sblocca tutto» (Windows riavvia l'app come amministratore): sezione aperta e suoi filtri.
// L'oggetto arriva dalla pagina e torna dal file delle preferenze: qui si accettano solo campi noti,
// con tipi, valori ammessi e lunghezze controllati. Tutto il resto si scarta in silenzio.

const VIEWS = ['overview', 'processes', 'connections', 'performance'];

// Lunghezza massima dei testi (caratteri).
const LIMITS = { q: 100, program: 200 };

const SORT_DIRS = ['asc', 'desc'];
// Colonne ordinabili di ciascuna vista (src/renderer/views/processes.js e connections.js).
const SORT_KEYS = {
  processes: ['name', 'cpu', 'mem', 'conns', 'risk'],
  connections: ['program', 'remote', 'host', 'country', 'owner', 'state', 'risk'],
};
const SCOPES = ['internet', 'all'];
const LEVELS = [0, 1, 2];

// Campi ammessi per vista.
const FIELDS = {
  processes: ['q', 'sortKey', 'sortDir'],
  connections: ['q', 'scope', 'minLevel', 'program', 'sortKey', 'sortDir'],
};

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// Niente caratteri di controllo (né a capo né NUL): sono testi di una casella di ricerca.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
const okText = (v, max) => typeof v === 'string' && v.length <= max && !CONTROL.test(v);

function validField(view, key, v) {
  switch (key) {
    case 'q': return okText(v, LIMITS.q);
    case 'program': return okText(v, LIMITS.program);
    case 'sortKey': return SORT_KEYS[view].includes(v);
    case 'sortDir': return SORT_DIRS.includes(v);
    case 'scope': return SCOPES.includes(v);
    case 'minLevel': return LEVELS.includes(v);
    default: return false;
  }
}

// Filtri ripuliti per la vista: {} se non ce ne sono di validi.
function sanitizeFilters(view, raw) {
  const out = {};
  const fields = FIELDS[view];
  if (!fields || !isPlainObject(raw)) return out;
  for (const key of fields) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue;
    if (validField(view, key, raw[key])) out[key] = raw[key];
  }
  return out;
}

// { view, at?, filters? } oppure null se la sezione non è valida.
function sanitizeResume(raw) {
  if (!isPlainObject(raw) || !VIEWS.includes(raw.view)) return null;
  const out = { view: raw.view };
  if (Number.isFinite(raw.at)) out.at = raw.at;
  const filters = sanitizeFilters(raw.view, raw.filters);
  if (Object.keys(filters).length) out.filters = filters;
  return out;
}

module.exports = { VIEWS, LIMITS, SORT_KEYS, sanitizeFilters, sanitizeResume };
