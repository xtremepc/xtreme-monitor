// Avvio della pagina: lingua, barra laterale, router delle viste e dati dai canali di window.xm.
import { createI18n, pickLanguage, translateDom } from './i18n.js';
import { setFormatLocale } from './format.js';
import { createRouter } from './router.js';
import { systemHome } from './home.js';
import { icon } from './dom.js';
import * as overview from './views/overview.js';
import * as processes from './views/processes.js';
import * as connections from './views/connections.js';
import { createPlaceholder } from './views/placeholder.js';
import it from './locales/it.json';
import en from './locales/en.json';

const CHANNELS = ['perf', 'system', 'conns', 'procs', 'alerts', 'sensors'];
const SAVED_VIEWS = ['overview', 'processes', 'connections', 'performance']; // come VIEWS in store.js
const HISTORY = 60; // campioni CPU nel riquadro (60 s)

// Stato condiviso dalle viste: l'ultimo valore di ogni canale.
const state = {
  perf: null, system: null, conns: null, procs: null, alerts: null, sensors: null,
  cpuHistory: [], elevation: null, info: null,
};

const xm = window.xm;

function toastFn() {
  const el = document.getElementById('toast');
  const text = el.querySelector('.toast-text');
  let timer = null;
  return (msg) => {
    text.textContent = msg;
    el.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => { el.hidden = true; }, 5000);
  };
}

async function start() {
  if (!xm) return; // pagina aperta fuori dall'app
  const [info, prefs] = await Promise.all([
    xm.app.info().catch(() => ({})),
    xm.store.get().catch(() => ({})),
  ]);
  state.info = info;
  const i18n = createI18n({ it, en }, pickLanguage(prefs && prefs.language, info.locale || navigator.language));
  const { t } = i18n;
  document.documentElement.lang = i18n.lang;
  setFormatLocale(i18n.lang, t);
  translateDom(document, t);
  const platform = info.platform || 'darwin';
  document.documentElement.dataset.platform = platform === 'win32' ? 'win' : 'mac';

  const toast = toastFn();
  const unlockBtn = document.getElementById('unlock');
  const unlocked = document.getElementById('unlocked');
  unlocked.prepend(icon('unlocked'));
  document.querySelector('.nav-info').prepend(icon('info'));
  const unlockSub = document.getElementById('unlock-sub');
  const subText = () => t(platform === 'win32' ? 'unlock.sub.win' : 'unlock.sub.mac');
  unlockSub.textContent = subText();

  let router = null;
  const push = (changed) => router && router.update({ ...state, changed });

  function showElevation(el) {
    state.elevation = el;
    const on = Boolean(el && el.elevated);
    unlockBtn.hidden = on;
    unlocked.hidden = !on;
    push('elevation');
  }
  const refreshElevation = () => xm.app.elevation().then(showElevation).catch(() => {});

  let unlocking = false;
  async function unlock() {
    if (unlocking) return;
    unlocking = true;
    unlockBtn.disabled = true;
    unlockSub.textContent = t('unlock.working');
    let r;
    // Windows riavvia l'app: si salvano la sezione e i suoi filtri (ricerca, ordinamento...), validati nel principale.
    try { r = await xm.app.elevate({ view: router.current(), filters: router.filters() || undefined }); } catch { r = { ok: false, reason: 'failed' }; }
    unlocking = false;
    unlockBtn.disabled = false;
    unlockSub.textContent = subText();
    // Windows: con ok l'app si sta riavviando come amministratore.
    if (r && r.ok) refreshElevation();
    else if (r && r.reason === 'cancelled') toast(t('unlock.cancelled'));
    else toast(t('unlock.failed'));
  }
  unlockBtn.addEventListener('click', unlock);

  const navItems = [...document.querySelectorAll('[data-nav]')];
  const ctx = {
    t, lang: i18n.lang, xm, platform, toast, unlock,
    home: systemHome(info.region),
    state: () => state,
    navigate: (name, params) => router.show(name, params),
  };
  const info2 = createPlaceholder('nav.info', (c) => {
    const p = document.createElement('p');
    p.className = 'ph-text';
    p.textContent = c.t('info.version', { version: (state.info && state.info.version) || '' });
    return p;
  });
  router = createRouter({
    el: document.getElementById('view'),
    ctx,
    views: {
      overview,
      processes,
      connections,
      performance: createPlaceholder('nav.performance'),
      info: info2,
    },
    onChange: (name) => {
      for (const b of navItems) {
        if (b.dataset.nav === name) b.setAttribute('aria-current', 'page');
        else b.removeAttribute('aria-current');
      }
      if (SAVED_VIEWS.includes(name)) xm.store.set({ lastView: name }).catch(() => {});
    },
  });
  for (const b of navItems) b.addEventListener('click', () => router.show(b.dataset.nav));

  for (const ch of CHANNELS) {
    xm.on(ch, (data) => {
      state[ch] = data;
      if (ch === 'perf') {
        state.cpuHistory = [...state.cpuHistory, data && data.cpu ? data.cpu.load : null].slice(-HISTORY);
      }
      push(ch);
    });
  }

  // Dopo «Sblocca tutto» (Windows): stessa sezione con gli stessi filtri (le viste li ricontrollano).
  const resume = info.resume && SAVED_VIEWS.includes(info.resume.view) ? info.resume.view : null;
  const resumeFilters = resume && info.resume.filters && typeof info.resume.filters === 'object' ? info.resume.filters : null;
  if (resume) router.show(resume, resumeFilters ? { filters: resumeFilters } : {});
  else router.show(SAVED_VIEWS.includes(prefs && prefs.lastView) ? prefs.lastView : 'overview');
  await refreshElevation();
  // Mac: lo sblocco dura finché il ciclo di root scrive dati freschi; si ricontrolla ogni 15 s.
  if (platform === 'darwin') setInterval(refreshElevation, 15000);
  document.documentElement.dataset.ready = 'true';
}

start().catch((err) => console.error('[xm] avvio', err));
