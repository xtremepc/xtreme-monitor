// Router delle viste. Ogni vista è un modulo views/<nome>.js con:
//   mount(el, ctx)  → disegna dentro el; ctx contiene t, xm, navigate, state() e params (dalla navigazione)
//   update(data)    → nuovi dati: data = { ...stato, changed: '<canale>' }; tocca solo ciò che è cambiato
//   unmount()       → toglie timer e ascoltatori
//   getFilters()    → (facoltativa) filtri da riprendere dopo il riavvio di «Sblocca tutto»
//   setParams(p)    → (facoltativa) nuova navigazione verso la vista già aperta (es. un altro processo)
// Si aggiorna solo la vista attiva. Un errore in una vista non ferma l'app.

export function createRouter({ el, views, ctx = {}, onChange = () => {} }) {
  let name = null;
  let view = null;

  const safe = (fn) => {
    try { fn(); } catch (err) { console.error('[xm] vista', name, err); }
  };

  function show(next, params = {}) {
    if (!views[next]) return false;
    if (next === name) {
      // Stessa vista: niente rimontaggio; i parametri nuovi (se ci sono) vanno a setParams.
      if (view && typeof view.setParams === 'function' && params && Object.keys(params).length) safe(() => view.setParams(params));
      return false;
    }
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

  // Filtri della vista attiva (ricerca, ordinamento...) o null.
  function filters() {
    let f = null;
    if (view && typeof view.getFilters === 'function') safe(() => { f = view.getFilters(); });
    return f && typeof f === 'object' ? f : null;
  }

  // Ridisegna la vista attiva (es. dopo il cambio di lingua) tenendo i suoi filtri.
  function remount() {
    if (!name) return;
    const cur = name;
    const f = filters();
    if (view) safe(() => view.unmount());
    name = null;
    view = null;
    show(cur, f ? { filters: f } : {});
  }

  return { show, update, filters, remount, current: () => name };
}
