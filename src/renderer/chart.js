// Grafico a linea su canvas, nitido con devicePixelRatio. Si ridisegna solo quando arrivano valori nuovi
// o cambia la dimensione. values: numeri 0..max (null = buco); la finestra è di `points` campioni.

// Scala automatica per i riquadri piccoli (come la bozza: la linea usa tutta l'altezza): il picco più il 10%,
// arrotondato alla decina, con un minimo di 40 e mai oltre 100. Il valore esatto è scritto accanto.
export function niceMax(values, min = 40, cap = 100) {
  let peak = 0;
  for (const v of values || []) if (typeof v === 'number' && Number.isFinite(v) && v > peak) peak = v;
  return Math.min(cap, Math.max(min, Math.ceil((peak * 1.1) / 10) * 10));
}

// max: un numero fisso oppure 'auto' (niceMax).
export function createLineChart(canvas, { color = '#C1272D', max = 100, points = 60, lineWidth = 2, fill = null } = {}) {
  const ctx = canvas.getContext('2d');
  let values = [];
  let size = { w: 0, h: 0, dpr: 1 };

  function resize() {
    const r = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(r.width));
    const h = Math.max(1, Math.round(r.height));
    if (w === size.w && h === size.h && dpr === size.dpr) return false;
    size = { w, h, dpr };
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    return true;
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
    ctx.beginPath();
    let started = false;
    let firstX = 0;
    let lastX = 0;
    values.forEach((v, i) => {
      if (typeof v !== 'number' || !Number.isFinite(v)) { started = false; return; }
      const x = pad + (offset + i) * step;
      const y = yOf(v);
      if (!started) { ctx.moveTo(x, y); started = true; if (!firstX) firstX = x; } else ctx.lineTo(x, y);
      lastX = x;
    });
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
    if (fill && lastX > firstX) {
      ctx.lineTo(lastX, h);
      ctx.lineTo(firstX, h);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    }
  }

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (resize()) draw(); }) : null;
  if (ro) ro.observe(canvas);
  resize();

  return {
    set(next) {
      values = Array.isArray(next) ? next.slice(-points) : [];
      resize();
      draw();
    },
    destroy() { if (ro) ro.disconnect(); },
  };
}
