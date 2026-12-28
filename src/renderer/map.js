// Mappa del mondo: proiezione, aggregazione per paese, archi e disegno SVG con aggiornamenti mirati.

// Proiezione equirettangolare della bozza: 1000 unità per 360° di longitudine, stessa scala in latitudine,
// equatore a y = 265,6 (riquadro 1000×470; si mostra la fascia viewBox 0 30 1000 380, come nella bozza).
export const K = 1000 / 360;
export const Y0 = 265.6;
export const VIEWBOX = '0 30 1000 380';

export function project(lon, lat) {
  return [(lon + 180) * K, Y0 - lat * K];
}

// Motivi propri del processo che possono colorare le sue destinazioni (al massimo «da controllare»):
// il rosso e l'impulso vengono SOLO da una prova sulla connessione (conn.risk.level === 2, es. IP in lista).
// Un programma sospetto che parla con una CDN non deve far diventare sospetto il paese della CDN.
// public_listener_user_dir riguarda chi si collega a noi, non le destinazioni: escluso.
const OWN_CODES = new Set(['fake_system_name', 'unsigned_temp_internet', 'remote_access_active', 'unsigned_internet']);

function ownLevel(risk) {
  if (!risk || !Array.isArray(risk.reasons)) return 0;
  return risk.reasons.some((r) => r && OWN_CODES.has(r.code)) ? 1 : 0;
}

// Livello di una connessione verso internet come lo mostra l'app (mappa e vista Connessioni):
// la sua prova (fino a «sospetto») o i dubbi sul programma (al massimo «da controllare»).
export function destLevel(conn, procRisk) {
  const own = (conn && conn.risk && conn.risk.level) || 0;
  const pub = Boolean(conn && conn.ip && conn.ip.scope === 'public');
  return Math.max(own, pub ? ownLevel(procRisk) : 0);
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// conns: [{ ...Connection, ip, risk }]; procs (facoltativo): ProcInfo[] con risk.
// → [{ countryCode, countryName, lat, lon, count, level, pids }]. Solo IP pubblici con posizione.
export function aggregateByCountry(conns, procs = null) {
  if (!Array.isArray(conns)) return [];
  const own = new Map();
  if (Array.isArray(procs)) for (const p of procs) if (p) own.set(p.pid, ownLevel(p.risk));
  const by = new Map();
  for (const c of conns) {
    const ip = c && c.ip;
    if (!ip || ip.scope !== 'public' || !ip.countryCode || !isNum(ip.lat) || !isNum(ip.lon)) continue;
    let pt = by.get(ip.countryCode);
    if (!pt) {
      pt = { countryCode: ip.countryCode, countryName: ip.countryName || null, lat: ip.lat, lon: ip.lon, count: 0, level: 0, pids: [] };
      by.set(ip.countryCode, pt);
    }
    pt.count++;
    const lv = Math.max((c.risk && c.risk.level) || 0, Math.min(1, own.get(c.pid) || 0));
    if (lv > pt.level) pt.level = lv;
    if (c.pid !== null && c.pid !== undefined && !pt.pids.includes(c.pid)) pt.pids.push(c.pid);
  }
  return [...by.values()];
}

// Arco come nella bozza: curva quadratica con il punto di controllo sopra il punto medio,
// alzato del 28% della distanza.
export function arcPath(from, to) {
  const [x0, y0] = from;
  const [x1, y1] = to;
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2 - dist * 0.28;
  const f = (n) => n.toFixed(1);
  return `M${f(x0)},${f(y0)} Q${f(cx)},${f(cy)} ${f(x1)},${f(y1)}`;
}

// Dati dei puntini (world-dots.json) → un solo <path>: migliaia di cerchi in un elemento.
export function dotsPath(dots, r = 2.1) {
  const d = [];
  for (let i = 0; i < dots.length; i += 2) {
    const x = dots[i];
    const y = dots[i + 1];
    d.push(`M${(x - r).toFixed(1)},${y}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0`);
  }
  return d.join('');
}

// Stile per livello (bozza): colore, spessore dell'arco, raggio del punto.
export const LEVEL_STYLE = [
  { cls: 'lv-ok', color: '#8E959C', width: 1.2, opacity: 0.55, r: 3.5 },
  { cls: 'lv-warn', color: '#E0A100', width: 2, opacity: 1, r: 4.5 },
  { cls: 'lv-bad', color: '#E5484D', width: 2.6, opacity: 1, r: 5.5 },
];

const NS = 'http://www.w3.org/2000/svg';
function svgEl(name, attrs = {}) {
  const el = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}
function setAttr(el, name, value) {
  const v = String(value);
  if (el.getAttribute(name) !== v) el.setAttribute(name, v);
}
function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

// Disegno della mappa dentro un <svg>. I puntini si disegnano una volta; archi e punti sono tenuti
// per codice paese e aggiornati solo negli attributi che cambiano.
// opts: { dots, onSelect(code), label(pt) → testo o null, aria(pt) → testo, homeLabel }
export function createMapView(svg, { dots = [], onSelect = () => {}, label = () => null, aria = () => '', homeLabel = '' } = {}) {
  svg.setAttribute('viewBox', VIEWBOX);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.appendChild(svgEl('path', { class: 'm-dots', d: dotsPath(dots), fill: '#383C42' }));
  const gArcs = svg.appendChild(svgEl('g', { class: 'm-arcs' }));
  const gPts = svg.appendChild(svgEl('g', { class: 'm-points' }));
  const gLabels = svg.appendChild(svgEl('g', { class: 'm-labels' }));
  const gHome = svg.appendChild(svgEl('g', { class: 'm-home' }));
  const homeDot = gHome.appendChild(svgEl('circle', { r: 5, fill: '#F3F4F5' }));
  const homeText = gHome.appendChild(svgEl('text', { class: 'm-label m-home-label', 'text-anchor': 'end' }));
  homeText.textContent = homeLabel;
  gHome.style.display = 'none';

  let home = null; // [x, y]
  const items = new Map(); // codice → { arc, g, dot, pulse, hit, text, key }
  let selected = null;
  let orderKey = '';

  function setHome(xy) {
    home = xy;
    if (!xy) { gHome.style.display = 'none'; return; }
    gHome.style.display = '';
    setAttr(homeDot, 'cx', xy[0].toFixed(1));
    setAttr(homeDot, 'cy', xy[1].toFixed(1));
    setAttr(homeText, 'x', (xy[0] - 10).toFixed(1));
    setAttr(homeText, 'y', (xy[1] + 22).toFixed(1));
  }

  function create(code) {
    const arc = gArcs.appendChild(svgEl('path', { fill: 'none', 'stroke-linecap': 'round' }));
    const g = gPts.appendChild(svgEl('g', { class: 'm-pt', tabindex: '0', role: 'button', 'data-code': code }));
    const pulse = g.appendChild(svgEl('circle', { class: 'm-pulse', r: 6, fill: 'none', 'stroke-width': 1.5 }));
    const ring = g.appendChild(svgEl('circle', { class: 'm-ring', r: 10, fill: 'none' }));
    const dot = g.appendChild(svgEl('circle', { class: 'm-dot' }));
    const hit = g.appendChild(svgEl('circle', { class: 'm-hit', r: 12, fill: 'transparent' }));
    const text = gLabels.appendChild(svgEl('text', { class: 'm-label' }));
    const activate = () => onSelect(code);
    g.addEventListener('click', activate);
    g.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); }
    });
    const it = { arc, g, dot, pulse, ring, hit, text, key: '' };
    items.set(code, it);
    return it;
  }

  function remove(code) {
    const it = items.get(code);
    if (!it) return;
    it.arc.remove(); it.g.remove(); it.text.remove();
    items.delete(code);
  }

  // points: uscita di aggregateByCountry. Disegna prima i normali, poi i più gravi (sopra).
  function update(points) {
    const seen = new Set();
    const sorted = [...points].sort((a, b) => a.level - b.level || b.count - a.count);
    for (const pt of sorted) {
      seen.add(pt.countryCode);
      const it = items.get(pt.countryCode) || create(pt.countryCode);
      const [x, y] = project(pt.lon, pt.lat);
      const st = LEVEL_STYLE[pt.level] || LEVEL_STYLE[0];
      const lbl = pt.level > 0 ? label(pt) : null;
      const key = `${pt.level}|${x.toFixed(1)}|${y.toFixed(1)}|${home ? home.join() : ''}|${lbl || ''}`;
      setAttr(it.g, 'aria-label', aria(pt));
      Object.assign(it, { lbl, x, y, level: pt.level, count: pt.count, color: st.color });
      if (it.key === key) continue;
      it.key = key;
      setAttr(it.g, 'class', `m-pt ${st.cls}${selected === pt.countryCode ? ' is-selected' : ''}`);
      const same = home && Math.hypot(home[0] - x, home[1] - y) < 4;
      setAttr(it.arc, 'd', home && !same ? arcPath(home, [x, y]) : '');
      setAttr(it.arc, 'stroke', st.color);
      setAttr(it.arc, 'stroke-width', st.width);
      setAttr(it.arc, 'opacity', st.opacity);
      for (const c of [it.dot, it.pulse, it.ring, it.hit]) { setAttr(c, 'cx', x.toFixed(1)); setAttr(c, 'cy', y.toFixed(1)); }
      setAttr(it.dot, 'r', same ? st.r + 3 : st.r);
      setAttr(it.dot, 'fill', same ? 'none' : st.color);
      setAttr(it.dot, 'stroke', same ? st.color : 'none');
      setAttr(it.dot, 'stroke-width', same ? 2 : 0);
      setAttr(it.pulse, 'stroke', st.color);
      it.pulse.style.display = pt.level === 2 ? '' : 'none';
    }
    for (const code of [...items.keys()]) if (!seen.has(code)) remove(code);
    placeLabels();
    // L'ordine nel DOM segue il livello (i sospetti sopra gli altri): si riordina solo se cambia.
    const order = sorted.map((p) => p.countryCode).join();
    if (order !== orderKey) {
      orderKey = order;
      for (const p of sorted) {
        const it = items.get(p.countryCode);
        gPts.appendChild(it.g);
        gArcs.appendChild(it.arc);
      }
    }
  }

  // Etichette dei punti da controllare e sospetti, senza sovrapposizioni: si prova a destra sopra/sotto,
  // poi a sinistra; se nessun posto è libero l'etichetta si nasconde (il punto resta, con il suo elenco).
  function placeLabels() {
    const boxes = [];
    if (home) boxes.push([home[0] - 10 - homeLabel.length * 8.2, home[1] + 8, home[0] - 10, home[1] + 27]);
    const overlaps = (b) => boxes.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]);
    const list = [...items.values()].filter((it) => it.lbl).sort((a, b) => b.level - a.level || b.count - a.count);
    for (const it of [...items.values()]) if (!it.lbl) it.text.style.display = 'none';
    for (const it of list) {
      const w = it.lbl.length * 8.6; // larghezza stimata a 17 unità, peso 600
      const first = it.level === 2 ? -10 : 4;
      const cands = [['start', 10, first], ['start', 10, first === 4 ? -10 : 18], ['end', -10, first], ['end', -10, first === 4 ? -10 : 18]];
      let placed = null;
      for (const [anchor, dx, dy] of cands) {
        const tx = it.x + dx;
        const ty = it.y + dy;
        const b = anchor === 'start' ? [tx, ty - 14, tx + w, ty + 4] : [tx - w, ty - 14, tx, ty + 4];
        if (b[0] < 2 || b[2] > 998 || b[1] < 32) continue;
        if (overlaps(b)) continue;
        placed = { anchor, tx, ty, b };
        break;
      }
      if (!placed) { it.text.style.display = 'none'; continue; }
      boxes.push(placed.b);
      setAttr(it.text, 'x', placed.tx.toFixed(1));
      setAttr(it.text, 'y', placed.ty.toFixed(1));
      setAttr(it.text, 'text-anchor', placed.anchor);
      setAttr(it.text, 'fill', it.color);
      setText(it.text, it.lbl);
      if (it.text.style.display) it.text.style.display = '';
    }
  }

  function select(code) {
    selected = code;
    for (const [c, it] of items) it.g.classList.toggle('is-selected', c === code);
  }

  function focusPoint(code) {
    const it = items.get(code);
    if (it) it.g.focus();
  }

  return { setHome, update, select, focusPoint, count: () => items.size };
}
