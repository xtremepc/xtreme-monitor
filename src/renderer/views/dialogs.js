// Finestre di dialogo: conferma di chiusura (con la seconda conferma per la chiusura forzata), spiegazione
// di PawnIO, «Impostazioni e informazioni» (lingua, versione, licenze, liste) e testi lunghi (licenze).
// I dettagli di un programma sono nella vista Processi.
import { h, icon } from '../dom.js';
import { KILL_REASONS } from '../texts.js';
import { iconSlot, paintIcon } from '../procicon.js';

// Finestra modale con <dialog>: Esc e «Annulla» restituiscono null. actions: [{ label, kind, value, focus }].
// body: elenco di nodi già costruiti (mai HTML in stringa).
export function openDialog({ title, body = [], actions = [], cls = '' }) {
  return new Promise((resolve) => {
    const dlg = h('dialog', `dlg ${cls}`.trim());
    const head = h('h2', 'dlg-title', title);
    head.id = `dlg-t-${Date.now()}`;
    dlg.setAttribute('aria-labelledby', head.id);
    const content = h('div', 'dlg-body');
    for (const n of body) if (n) content.append(typeof n === 'string' ? h('p', null, n) : n);
    const bar = h('div', 'dlg-actions');
    let result = null;
    let focusBtn = null;
    for (const a of actions) {
      const b = h('button', `btn ${a.kind ? `btn-${a.kind}` : 'btn-ghost'}`, a.label);
      b.type = 'button';
      b.addEventListener('click', () => { result = a.value; dlg.close(); });
      if (a.focus) focusBtn = b;
      bar.append(b);
    }
    dlg.append(head, content, bar);
    dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
    document.body.append(dlg);
    dlg.showModal();
    if (focusBtn) focusBtn.focus();
  });
}

const nameOf = (t, proc) => (proc && (proc.displayName || proc.name)) || t('proc.unknown');

// Riga del programma nella conferma (spec: nome, icona e cosa succede): icona, nome e percorso.
function procRow(ctx, proc) {
  const row = h('div', 'dlg-proc');
  const ic = iconSlot('pi pi-lg');
  paintIcon(ic, ctx.xm, proc.path || null);
  const txt = h('div', 'dlg-proc-text');
  txt.append(h('b', null, nameOf(ctx.t, proc)), h('span', null, proc.path || proc.name || ''));
  row.append(ic, txt);
  return row;
}

// Chiusura di un processo: conferma (testo della spec), poi gentile → (se serve) forzata con seconda conferma.
// Esiti di xm.procs.kill e cosa si fa:
//   needs_force / still_running → seconda conferma «Chiudi forzatamente», poi force:true;
//   needs_admin → Mac: «Chiudi come amministratore» (admin:true, chiede la password);
//                 Windows senza privilegi: propone «Sblocca tutto»; già sbloccato: solo il messaggio;
//   changed / gone / invalid / failed → messaggio (la vista si ridisegna con l'ultimo elenco);
//   cancelled → messaggio tranquillo; protected → nessuna richiesta (il pulsante è già disattivato).
// Restituisce { ok, reason }: reason null se chiuso, 'cancelled' anche quando l'utente annulla una conferma.
export async function confirmKill(ctx, proc) {
  const { t } = ctx;
  const name = nameOf(t, proc);
  if (!proc || proc.protected) { ctx.toast(t('kill.protected')); return { ok: false, reason: 'protected' }; }
  const cancel = { label: t('kill.confirm.cancel'), value: false, focus: true };
  const ok = await openDialog({
    title: t('kill.confirm.title', { name }),
    body: [procRow(ctx, proc), t('kill.confirm.body')],
    actions: [cancel, { label: t('kill.confirm.ok'), kind: 'danger', value: true }],
  });
  if (!ok) return { ok: false, reason: 'cancelled' };
  const target = { pid: proc.pid, path: proc.path ?? null, startTime: proc.startTime ?? null };
  if (typeof proc.name === 'string') target.name = proc.name;
  let opts = { force: false, admin: false };
  for (let i = 0; i < 4; i++) {
    let r;
    try {
      r = await ctx.xm.procs.kill(target, opts);
    } catch {
      r = { ok: false, reason: 'failed' };
    }
    if (r && r.ok) { ctx.toast(t('kill.done', { name })); return { ok: true, reason: null }; }
    const reason = r && KILL_REASONS.includes(r.reason) ? r.reason : 'failed';
    if ((reason === 'needs_force' || reason === 'still_running') && !opts.force) {
      // Seconda conferma: il programma non risponde, la chiusura forzata perde il lavoro non salvato.
      const force = await openDialog({
        title: t('kill.force.title', { name }),
        body: [t('kill.needs_force'), t('kill.confirm.body')],
        actions: [cancel, { label: t('kill.force.ok'), kind: 'danger', value: true }],
      });
      if (!force) return { ok: false, reason: 'cancelled' };
      opts = { ...opts, force: true };
      continue;
    }
    if (reason === 'needs_admin') {
      const mac = ctx.platform === 'darwin';
      const st = typeof ctx.state === 'function' ? ctx.state() : null;
      const elevated = Boolean(st && st.elevation && st.elevation.elevated);
      // Mac con la password già data, o Windows già amministratore: non c'è altro da proporre.
      if ((mac && opts.admin) || (!mac && elevated)) { ctx.toast(t('kill.failed')); return { ok: false, reason }; }
      const go = await openDialog({
        title: t('kill.admin.title', { name }),
        body: [t('kill.needs_admin'), mac ? t('kill.admin.mac.help') : t('kill.unlock.help')],
        actions: [cancel, { label: mac ? t('kill.admin.mac') : t('kill.unlock'), kind: 'primary', value: true }],
      });
      if (!go) return { ok: false, reason: 'cancelled' };
      if (!mac) { ctx.unlock(); return { ok: false, reason }; }
      opts = { ...opts, admin: true };
      continue;
    }
    ctx.toast(t(`kill.${reason}`));
    return { ok: false, reason };
  }
  ctx.toast(t('kill.failed'));
  return { ok: false, reason: 'failed' };
}

// PawnIO (Windows): spiega e apre la pagina ufficiale. Nessuna installazione automatica.
export async function showPawnio(ctx) {
  const { t } = ctx;
  const go = await openDialog({
    title: t('pawnio.title'),
    body: [t('pawnio.body')],
    actions: [{ label: t('pawnio.close'), value: false, focus: true }, { label: t('pawnio.open'), kind: 'primary', value: true }],
  });
  if (!go) return;
  try {
    const r = await ctx.xm.app.pawnioPage();
    if (r && typeof r.page === 'string') await ctx.xm.openExternal(r.page);
  } catch { /* nulla da fare: la pagina non si apre */ }
}

// ---- Impostazioni e informazioni ----

// Link esterni dell'app: solo https, aperti nel browser dal processo principale (che ricontrolla).
function extLink(ctx, href, text) {
  const a = h('a', 'ext', text);
  a.href = href;
  a.addEventListener('click', (e) => {
    e.preventDefault();
    if (/^https:\/\//.test(href)) ctx.xm.openExternal(href).catch(() => {});
  });
  return a;
}

const SITE_PAGE = 'https://xtremepc.it/download#xtreme-monitor';

// Componenti di terzi inclusi nell'app. d3-geo e topojson-client servono solo a generare i puntini
// della mappa (scripts/): il loro codice non è nell'app, quindi non compaiono.
const THIRD_PARTY = [
  { name: 'Electron', desc: 'about.tp.electron', lic: 'MIT', url: 'https://github.com/electron/electron' },
  { name: 'systeminformation', desc: 'about.tp.si', lic: 'MIT', url: 'https://github.com/sebhildebrandt/systeminformation' },
  { name: 'mmdb-lib', desc: 'about.tp.mmdb', lic: 'MIT', url: 'https://github.com/runk/mmdb-lib' },
  { name: 'LibreHardwareMonitorLib', desc: 'about.tp.lhm', lic: 'MPL 2.0', licUrl: 'https://www.mozilla.org/MPL/2.0/', url: 'https://github.com/LibreHardwareMonitor/LibreHardwareMonitor', urlKey: 'about.source' },
  { name: 'Archivo', desc: 'about.tp.archivo', lic: 'SIL OFL 1.1', url: 'https://github.com/Omnibus-Type/Archivo', text: 'font' },
  { name: 'DB-IP Lite', desc: 'about.tp.dbip', lic: 'CC BY 4.0', licUrl: 'https://creativecommons.org/licenses/by/4.0/', cite: 'IP Geolocation by DB-IP', url: 'https://db-ip.com' },
  // Dati di Natural Earth (pubblico dominio) presi tramite il pacchetto world-atlas (licenza ISC).
  { name: 'Natural Earth', desc: 'about.tp.atlas', licKey: 'about.lic.pd.atlas', url: 'https://github.com/topojson/world-atlas' },
];

// Liste di IP (nomi di src/main/lists.js): fonte e condizioni; la data arriva da xm.lists.info().
const LISTS = [
  { name: 'ipsum-5', title: 'IPsum (livello 5)', desc: 'about.list.ipsum', lic: 'Unlicense', url: 'https://github.com/stamparm/ipsum' },
  { name: 'spamhaus-drop', title: 'Spamhaus DROP', desc: 'about.list.spamhaus', licKey: 'about.lic.terms', url: 'https://www.spamhaus.org/drop/terms/' },
  { name: 'tor-exit', title: 'Tor Project · nodi di uscita', titleEn: 'Tor Project · exit nodes', desc: 'about.list.tor', licKey: 'about.lic.public', url: 'https://check.torproject.org/torbulkexitlist' },
  { name: 'feodo', title: 'abuse.ch Feodo Tracker', desc: 'about.list.feodo', lic: 'CC0', url: 'https://feodotracker.abuse.ch/blocklist/' },
];

function fmtDate(lang, ms) {
  const opts = lang === 'en' ? { dateStyle: 'medium' } : { day: '2-digit', month: '2-digit', year: 'numeric' };
  return new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'it-IT', opts).format(new Date(ms));
}

function listDate(t, lang, info) {
  if (!info || !Number.isFinite(info.updatedAt)) return t('about.list.never');
  const date = fmtDate(lang, info.updatedAt);
  return info.from === 'bundled' ? t('about.list.bundled', { date }) : t('about.list.updated', { date });
}

// Testo lungo (licenza dell'app o del carattere) in una seconda finestra, sopra quella delle informazioni.
export function showText(ctx, title, text) {
  const pre = h('pre', 'dlg-pre', text || '');
  pre.tabIndex = 0;
  return openDialog({ title, body: [pre], actions: [{ label: ctx.t('about.close'), value: true, focus: true }], cls: 'dlg-license' });
}

// Finestra «Impostazioni e informazioni» (come la radio: lingua, poi le informazioni).
// opts: { version, licenseText, fontLicenseText, update, getLanguage() → 'it'|'en'|null,
//         onLanguage(pref) → { t, lang } nuovi (la finestra si ridisegna nella nuova lingua) }.
export function showAbout(ctx, opts) {
  let cur = { ...ctx };
  let lists = null;
  const dlg = h('dialog', 'dlg dlg-about');
  const head = h('div', 'dlg-head');
  const title = h('h2', 'dlg-title');
  title.id = `dlg-t-${Date.now()}`;
  dlg.setAttribute('aria-labelledby', title.id);
  const close = h('button', 'icon-btn dlg-x');
  close.type = 'button';
  close.append(icon('close'));
  close.addEventListener('click', () => dlg.close());
  head.append(title, close);
  const body = h('div', 'dlg-body');
  dlg.append(head, body);

  function section(cls, label) {
    const s = h('section', `ab-sec ${cls}`);
    s.append(h('h3', 'ab-h', label));
    body.append(s);
    return s;
  }

  function build() {
    const { t, lang } = cur;
    const scroll = body.scrollTop;
    setTitle();
    body.replaceChildren();

    // Lingua
    const langSec = section('ab-lang', t('about.lang'));
    const seg = h('div', 'seg ab-seg');
    seg.setAttribute('role', 'radiogroup');
    seg.setAttribute('aria-label', t('about.lang'));
    const pref = opts.getLanguage ? opts.getLanguage() : null;
    for (const [value, label] of [['auto', t('about.lang.auto')], ['it', 'Italiano'], ['en', 'English']]) {
      const l = h('label', 'seg-opt');
      const input = h('input');
      input.type = 'radio';
      input.name = 'xm-lang';
      input.value = value;
      input.checked = (pref || 'auto') === value;
      input.addEventListener('change', () => {
        if (!input.checked) return;
        const next = opts.onLanguage ? opts.onLanguage(value === 'auto' ? null : value) : null;
        if (next && typeof next.t === 'function') { cur = { ...cur, ...next }; build(); }
      });
      l.append(input, h('span', null, label));
      seg.append(l);
    }
    langSec.append(seg);

    // Informazioni
    const app = section('ab-app', t('about.app'));
    const id = h('div', 'ab-id');
    const name = h('div', 'ab-name');
    name.append(h('b', null, 'Xtreme Monitor'), h('span', null, t('about.version', { version: opts.version || '' })));
    id.append(name);
    const btns = h('div', 'ab-btns');
    const read = h('button', 'btn btn-dark', t('about.license.read'));
    read.type = 'button';
    read.addEventListener('click', () => showText(cur, t('about.license.title'), opts.licenseText));
    btns.append(read);
    id.append(btns);
    app.append(id);
    if (opts.update && opts.update.available) {
      const up = h('p', 'ab-update');
      up.append(h('span', null, t('about.update', { version: opts.update.version })), extLink(cur, opts.update.url, t('about.update.open')));
      app.append(up);
    }
    const site = h('p', 'ab-p');
    site.append(extLink(cur, SITE_PAGE, t('about.site')));
    app.append(site, h('p', 'ab-p ab-muted', t('about.copyright')), h('p', 'ab-p ab-muted', t('about.notice')));

    // Componenti di terzi
    const tp = section('ab-tp', t('about.thirdParty'));
    const ul = h('ul', 'ab-list');
    for (const c of THIRD_PARTY) {
      const li = h('li', 'ab-item');
      const top = h('div', 'ab-item-top');
      top.append(h('b', null, c.name), h('span', 'ab-lic', c.lic || t(c.licKey)));
      li.append(top, h('span', 'ab-desc', t(c.desc)));
      const links = h('div', 'ab-links');
      if (c.cite) links.append(extLink(cur, c.url, c.cite));
      else links.append(extLink(cur, c.url, c.urlKey ? t(c.urlKey) : c.url.replace(/^https:\/\//, '')));
      if (c.licUrl) links.append(extLink(cur, c.licUrl, t('about.license.link')));
      if (c.text === 'font') {
        const b = h('button', 'link-btn', t('about.read'));
        b.type = 'button';
        b.addEventListener('click', () => showText(cur, 'SIL Open Font License 1.1', opts.fontLicenseText));
        links.append(b);
      }
      li.append(links);
      ul.append(li);
    }
    tp.append(ul);

    // Liste di IP con data e fonte
    const ls = section('ab-lists', t('about.lists'));
    ls.append(h('p', 'ab-p ab-muted', t('about.lists.sub')));
    const ul2 = h('ul', 'ab-list');
    for (const l of LISTS) {
      const info = lists ? lists.find((x) => x && x.name === l.name) : null;
      const li = h('li', 'ab-item');
      li.dataset.list = l.name;
      const top = h('div', 'ab-item-top');
      top.append(h('b', null, lang === 'en' && l.titleEn ? l.titleEn : l.title), h('span', 'ab-lic', l.lic || t(l.licKey)));
      const meta = h('span', 'ab-desc');
      meta.textContent = `${t(l.desc)} · ${lists ? listDate(t, lang, info) : t('about.list.loading')}`;
      li.append(top, meta);
      const links = h('div', 'ab-links');
      links.append(extLink(cur, l.url, l.url.replace(/^https:\/\//, '')));
      li.append(links);
      ul2.append(li);
    }
    ls.append(ul2);
    body.scrollTop = scroll;
  }

  function setTitle() { title.textContent = cur.t('about.title'); close.setAttribute('aria-label', cur.t('about.close')); close.title = cur.t('about.close'); }

  build();
  return new Promise((resolve) => {
    dlg.addEventListener('close', () => { dlg.remove(); resolve(null); });
    document.body.append(dlg);
    dlg.showModal();
    // Date delle liste dal processo principale (in sottofondo: la finestra è già visibile).
    Promise.resolve()
      .then(() => (ctx.xm && ctx.xm.lists ? ctx.xm.lists.info() : []))
      .catch(() => [])
      .then((r) => { lists = Array.isArray(r) ? r : []; if (dlg.isConnected) build(); });
  });
}
