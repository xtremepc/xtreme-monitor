// Grafico a linea su canvas, nitido con devicePixelRatio. Si ridisegna solo quando arrivano valori nuovi
// o cambia la dimensione (dal ResizeObserver); a pagina nascosta non disegna e recupera al ritorno.
// values: numeri 0..max (null = buco); la finestra è di `points` campioni.

// Scala automatica per i riquadri piccoli (come la bozza: la linea usa tutta l'altezza): il picco più il 10%,
// arrotondato alla decina, con un minimo di 40 e mai oltre 100. Il valore esatto è scritto accanto.
export function niceMax(values, min = 40, cap = 100) {
  let peak = 0;
  for (const v of values || []) if (typeof v === 'number' && Number.isFinite(v) && v > peak) peak = v;
  return Math.min(cap, Math.max(min, Math.ceil((peak * 1.1) / 10) * 10));
}

// Serie a passo fisso per i grafici lunghi (5 minuti in Prestazioni) da campioni [istante ms, valore].
// A finestra nascosta i campioni arrivano ogni 5 s: i buchi fino a maxGapMs si uniscono con una retta
// tra i due campioni veri; quelli più lunghi (computer in stop, app appena aperta) restano vuoti (null).
// Il risultato ha spanMs/stepMs valori, l'ultimo all'istante end.
export function timeSeries(points, { end, spanMs = 300_000, stepMs = 1000, maxGapMs = 6000 } = {}) {
  const n = Math.max(1, Math.round(spanMs / stepMs));
  const out = new Array(n).fill(null);
  const ok = (v) => typeof v === 'number' && Number.isFinite(v);
  const pts = (points || []).filter((p) => Array.isArray(p) && ok(p[0]) && ok(p[1])).sort((a, b) => a[0] - b[0]);
  if (!pts.length || !ok(end)) return out;
  const half = stepMs / 2;
  let j = 0;
  for (let i = 0; i < n; i++) {
    const at = end - (n - 1 - i) * stepMs;
    while (j < pts.length - 1 && pts[j + 1][0] <= at) j++;
    const a = pts[j];
    const b = pts[j + 1];
    if (Math.abs(a[0] - at) <= half) out[i] = a[1];
    else if (b && Math.abs(b[0] - at) <= half) out[i] = b[1];
    else if (b && a[0] < at && b[0] > at && b[0] - a[0] <= maxGapMs) out[i] = a[1] + ((b[1] - a[1]) * (at - a[0])) / (b[0] - a[0]);
  }
  return out;
}

// max: un numero fisso oppure 'auto' (niceMax).
export function createLineChart(canvas, { color = '#C1272D', max = 100, points = 60, lineWidth = 2, fill = null } = {}) {
  const ctx = canvas.getContext('2d');
  let values = [];
  // Dimensione in pixel CSS: arriva solo dal ResizeObserver (nessuna lettura del layout a ogni campione).
  let css = { w: 0, h: 0 };
  let size = { w: 0, h: 0, dpr: 1 };
  let pending = false; // valori arrivati a pagina nascosta: si disegnano al ritorno
  let dead = false;

  // Allinea la tela alla dimensione nota (e al devicePixelRatio, che può cambiare spostando la finestra).
  function fit() {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(0, Math.round(css.w));
    const h = Math.max(0, Math.round(css.h));
    if (w === size.w && h === size.h && dpr === size.dpr) return;
    size = { w, h, dpr };
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }

  const isHidden = () => typeof document !== 'undefined' && document.hidden === true;

  function paint() {
    if (dead) return;
    if (isHidden()) { pending = true; return; }
    pending = false;
    fit();
    draw();
  }

  function draw() {
    const { w, h, dpr } = size;
    if (!w || !h) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const pad = lineWidth; // la linea non si taglia sui bordi
    const step = (w - pad * 2) / Math.max(1, points - 1);
    const offset = points - values.length; // i campioni nuovi entrano da destra
    const top = max === 'auto' ? niceMax(values) : max;
    const yOf = (v) => pad + (h - pad * 2) * (1 - Math.min(top, Math.max(0, v)) / top);
    // Tratti continui (un buco = null spezza la linea): ognuno si disegna e si riempie per conto suo.
    const segs = [];
    let cur = null;
    values.forEach((v, i) => {
      if (typeof v !== 'number' || !Number.isFinite(v)) { cur = null; return; }
      if (!cur) { cur = []; segs.push(cur); }
      cur.push([pad + (offset + i) * step, yOf(v)]);
    });
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const seg of segs) {
      if (fill && seg.length > 1) {
        ctx.beginPath();
        ctx.moveTo(seg[0][0], h);
        for (const [x, y] of seg) ctx.lineTo(x, y);
        ctx.lineTo(seg[seg.length - 1][0], h);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
      }
      ctx.beginPath();
      seg.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      // Un punto isolato (tra due buchi) resta visibile come un trattino.
      if (seg.length === 1) ctx.lineTo(seg[0][0] + 0.01, seg[0][1]);
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  }

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver((entries) => {
    const e = entries[entries.length - 1];
    if (!e || !e.contentRect) return;
    css = { w: e.contentRect.width, h: e.contentRect.height };
    paint();
  }) : null;
  if (ro) ro.observe(canvas);
  const onVisible = () => { if (pending && !isHidden()) paint(); };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);

  return {
    set(next) {
      values = Array.isArray(next) ? next.slice(-points) : [];
      paint();
    },
    destroy() {
      dead = true;
      if (ro) ro.disconnect();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
    },
  };
}
