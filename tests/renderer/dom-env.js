// Ambiente jsdom condiviso dai test delle viste: finestra globale, <dialog> (jsdom non ha showModal),
// altezza visibile finta per le tabelle virtuali e un aiuto per rispondere alle finestre di dialogo.
import { JSDOM } from 'jsdom';

export function setupDom({ bodyHeight = 400 } = {}) {
  const { window } = new JSDOM('<!doctype html><body><main id="v"></main></body>', { pretendToBeVisual: true });
  globalThis.window = window;
  globalThis.document = window.document;
  globalThis.HTMLElement = window.HTMLElement;
  window.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: () => () => {} });
  const D = window.HTMLDialogElement.prototype;
  D.showModal = function showModal() { this.open = true; };
  D.close = function close() {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent(new window.Event('close'));
  };
  // Solo il corpo delle tabelle virtuali ha un'altezza: il resto della pagina non serve.
  Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get() { return this.classList && this.classList.contains('vt-body') ? bodyHeight : 0; },
  });
  return window;
}

const tick = () => new Promise((r) => { setTimeout(r, 0); });

// Aspetta la finestra di dialogo aperta e preme il pulsante con quel testo. Restituisce il testo della finestra.
export async function answer(label) {
  for (let i = 0; i < 50; i++) {
    const dlg = document.querySelector('dialog[open]');
    if (dlg) {
      const btn = [...dlg.querySelectorAll('button')].find((b) => b.textContent === label);
      if (!btn) throw new Error(`pulsante «${label}» assente in: ${[...dlg.querySelectorAll('button')].map((b) => b.textContent).join(' | ')}`);
      const text = dlg.textContent;
      btn.click();
      await tick();
      return text;
    }
    await tick();
  }
  throw new Error(`nessuna finestra aperta per «${label}»`);
}

export async function flush(n = 5) {
  for (let i = 0; i < n; i++) await tick();
}
