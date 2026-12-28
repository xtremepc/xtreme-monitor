// Router delle viste. Ogni vista è un modulo views/<nome>.js con:
//   mount(el, ctx)  → disegna dentro el; ctx contiene t, xm, navigate, state() e params (dalla navigazione)
//   update(data)    → nuovi dati: data = { ...stato, changed: '<canale>' }; tocca solo ciò che è cambiato
//   unmount()       → toglie timer e ascoltatori
// Si aggiorna solo la vista attiva. Un errore in una vista non ferma l'app.

export function createRouter({ el, views, ctx = {}, onChange = () => {} }) {
  let name = null;
  let view = null;

  const safe = (fn) => {
    try { fn(); } catch (err) { console.error('[xm] vista', name, err); }
  };

  function show(next, params = {}) {
    if (!views[next] || next === name) return false;
    if (view) safe(() => view.unmount());
    el.replaceChildren();
    name = next;
    view = views[next];
    el.dataset.view = next;
    safe(() => view.mount(el, { ...ctx, params }));
    onChange(next);
    return true;
  }

  function update(data) {
    if (view) safe(() => view.update(data));
  }

  return { show, update, current: () => name };
}
