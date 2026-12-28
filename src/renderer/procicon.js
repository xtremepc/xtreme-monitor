// Icone dei programmi (window.xm.procs.icon): una richiesta per percorso, poi dalla memoria.
// Si accettano solo immagini data: PNG/JPEG (la CSP permette img-src data:); l'URL va nell'attributo src
// con setAttribute, mai in HTML. Senza icona resta il riquadro grigio generico.
import { icon } from './dom.js';

const cache = new Map(); // percorso → dataURL | null | Promise
const SAFE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;

function load(xm, path) {
  if (cache.has(path)) return cache.get(path);
  const p = Promise.resolve()
    .then(() => (xm && xm.procs && typeof xm.procs.icon === 'function' ? xm.procs.icon(path) : null))
    .catch(() => null)
    .then((url) => {
      const v = typeof url === 'string' && SAFE.test(url) ? url : null;
      cache.set(path, v);
      return v;
    });
  cache.set(path, p);
  return p;
}

// Contenuto fisso della cella icona: <img> nascosta finché non c'è un'icona vera, più il riquadro generico.
export function iconSlot(cls = 'pi') {
  const wrap = document.createElement('span');
  wrap.className = cls;
  const img = document.createElement('img');
  img.alt = '';
  img.width = 16;
  img.height = 16;
  img.hidden = true;
  wrap.append(img, icon('app', 'ico pi-generic'));
  return wrap;
}

// Mostra l'icona del percorso nella cella (subito se è già in memoria, altrimenti appena arriva).
export function paintIcon(wrap, xm, path) {
  const img = wrap.firstChild;
  const generic = wrap.lastChild;
  if (wrap.dataset.path === (path || '')) return;
  wrap.dataset.path = path || '';
  const show = (url) => {
    if (wrap.dataset.path !== (path || '')) return; // la riga nel frattempo mostra un altro programma
    if (url) { if (img.getAttribute('src') !== url) img.setAttribute('src', url); img.hidden = false; generic.hidden = true; } else { img.hidden = true; img.removeAttribute('src'); generic.hidden = false; }
  };
  if (!path) { show(null); return; }
  const v = cache.get(path);
  if (typeof v === 'string' || v === null) { show(v); return; }
  show(null);
  load(xm, path).then(show);
}
