// Vista provvisoria per le sezioni dei Task 11 e 12: titolo e una riga. Stessa interfaccia delle viste vere.
import { h } from '../dom.js';

export function createPlaceholder(titleKey, extra = null) {
  return {
    mount(el, ctx) {
      const box = h('section', 'placeholder');
      box.append(h('h1', 'ph-title', ctx.t(titleKey)), h('p', 'ph-text', ctx.t('placeholder.soon')));
      if (extra) { const x = extra(ctx); if (x) box.append(x); }
      el.append(box);
    },
    update() {},
    unmount() {},
  };
}
