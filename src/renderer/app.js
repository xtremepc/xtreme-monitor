// Avvio della pagina: lingua, barra laterale, router delle viste e dati dai canali di window.xm.
import { createI18n, pickLanguage, translateDom } from './i18n.js';
import { setFormatLocale } from './format.js';
import { createRouter } from './router.js';
import { systemHome } from './home.js';
import { icon } from './dom.js';
import * as overview from './views/overview.js';
import * as processes from './views/processes.js';
import * as connections from './views/connections.js';
import * as performance from './views/performance.js';
import { showAbout } from './views/dialogs.js';
import it from './locales/it.json';
import en from './locales/en.json';
// Testi delle licenze inclusi come testo (esbuild, loader .txt), come nella radio.
import licenseText from '../../LICENZA.txt';
import fontLicenseText from './fonts/OFL.txt';

const CHANNELS = ['perf', 'system', 'conns', 'procs', 'alerts', 'sensors'];
const SAVED_VIEWS = ['overview', 'processes', 'connections', 'performance']; // come VIEWS in store.js
const HISTORY = 60; // campioni CPU nel riquadro (60 s)
const PERF_HISTORY_MS = 305_000; // storia di Prestazioni: 5 minuti (più un margine per il primo punto)
const UPDATE_EVERY_MS = 6 * 3600_000; // la pagina richiede l'avviso ogni 6 ore; la rete al massimo una volta al giorno

// Stato condiviso dalle viste: l'ultimo valore di ogni canale.
const state = {
  perf: null, system: null, conns: null, procs: null, alerts: null, sensors: null,
  cpuHistory: [], perfHistory: [], elevation: null, info: null, update: null,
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
  const systemLocale = info.locale || navigator.language;
  let langPref = prefs && (prefs.language === 'it' || prefs.language === 'en') ? prefs.language : null;
  let i18n = createI18n({ it, en }, pickLanguage(langPref, systemLocale));
  let { t } = i18n;
  document.documentElement.lang = i18n.lang;
  setFormatLocale(i18n.lang, t);
  translateDom(document, t);
  const platform = info.platform || 'darwin';
  document.documentElement.dataset.platform = platform === 'win32' ? 'win' : 'mac';

  const toast = toastFn();
  const unlockBtn = document.getElementById('unlock');
  const unlocked = document.getElementById('unlocked');
  unlocked.prepend(icon('unlocked'));
  const aboutBtn = document.getElementById('about');
  aboutBtn.prepend(icon('info'));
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
  router = createRouter({
    el: document.getElementById('view'),
    ctx,
    views: {
      overview,
      processes,
      connections,
      performance,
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
        // Prestazioni: istante, uso totale e per core degli ultimi 5 minuti (a finestra nascosta ogni 5 s).
        if (data && Number.isFinite(data.t)) {
          const cut = data.t - PERF_HISTORY_MS;
          const keep = state.perfHistory.filter((x) => x.t >= cut && x.t < data.t);
          keep.push({ t: data.t, load: data.cpu ? data.cpu.load : null, perCore: data.cpu && Array.isArray(data.cpu.perCore) ? data.cpu.perCore : [] });
          state.perfHistory = keep;
        }
      }
      push(ch);
    });
  }

  // Lingua scelta nelle impostazioni: testi della barra, formati e vista aperta ridisegnata nella nuova lingua.
  function applyLanguage(pref) {
    langPref = pref === 'it' || pref === 'en' ? pref : null;
    xm.store.set({ language: langPref }).catch(() => {});
    i18n = createI18n({ it, en }, pickLanguage(langPref, systemLocale));
    t = i18n.t;
    ctx.t = t;
    ctx.lang = i18n.lang;
    document.documentElement.lang = i18n.lang;
    setFormatLocale(i18n.lang, t);
    translateDom(document, t);
    unlockSub.textContent = subText();
    paintUpdate();
    router.remount();
    return { t, lang: i18n.lang };
  }

  // Impostazioni e informazioni (lingua, versione, licenze, liste).
  let aboutOpen = false;
  aboutBtn.addEventListener('click', async () => {
    if (aboutOpen) return;
    aboutOpen = true;
    try {
      await showAbout(ctx, {
        version: info.version || '',
        licenseText,
        fontLicenseText,
        update: state.update,
        getLanguage: () => langPref,
        onLanguage: applyLanguage,
      });
    } finally {
      aboutOpen = false;
      aboutBtn.focus();
    }
  });

  // Avviso discreto di nuova versione nella barra laterale: compare solo se c'è.
  const updateBtn = document.getElementById('update');
  function paintUpdate() {
    const u = state.update;
    updateBtn.hidden = !(u && u.available);
    if (updateBtn.hidden) return;
    updateBtn.textContent = t('update.notice', { version: u.version });
    updateBtn.setAttribute('aria-label', t('update.label', { version: u.version }));
  }
  updateBtn.addEventListener('click', () => {
    const u = state.update;
    if (u && typeof u.url === 'string' && u.url.startsWith('https://')) xm.openExternal(u.url).catch(() => {});
  });
  const checkUpdate = () => xm.update.check().then((r) => {
    if (r && typeof r === 'object') { state.update = r; paintUpdate(); }
  }).catch(() => {});

  // Dopo «Sblocca tutto» (Windows): stessa sezione con gli stessi filtri (le viste li ricontrollano).
  const resume = info.resume && SAVED_VIEWS.includes(info.resume.view) ? info.resume.view : null;
  const resumeFilters = resume && info.resume.filters && typeof info.resume.filters === 'object' ? info.resume.filters : null;
  if (resume) router.show(resume, resumeFilters ? { filters: resumeFilters } : {});
  else router.show(SAVED_VIEWS.includes(prefs && prefs.lastView) ? prefs.lastView : 'overview');
  await refreshElevation();
  // Mac: lo sblocco dura finché il ciclo di root scrive dati freschi; si ricontrolla ogni 15 s.
  if (platform === 'darwin') setInterval(refreshElevation, 15000);
  // Nuova versione: all'avvio e poi ogni 6 ore (l'app resta spesso aperta a lungo).
  checkUpdate();
  setInterval(checkUpdate, UPDATE_EVERY_MS);
  document.documentElement.dataset.ready = 'true';
}

start().catch((err) => console.error('[xm] avvio', err));
