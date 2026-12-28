// Finestre di dialogo: conferma di chiusura (con la seconda conferma per la chiusura forzata), dettagli
// di un avviso, spiegazione di PawnIO. Il Task 11 le riusa dalla vista Processi.
import { h, icon, LEVEL_ICON } from '../dom.js';
import { KILL_REASONS, reasonText, reasonHelp, levelKey } from '../texts.js';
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
        title: name,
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

// Dettagli di un avviso: nome, livello (testo e icona), percorso, motivi con il consiglio.
export async function showDetails(ctx, proc, alert, { country = null } = {}) {
  const { t, lang } = ctx;
  const name = nameOf(t, proc);
  const lv = h('p', `dlg-level lv-${['ok', 'warn', 'bad'][alert.level] || 'ok'}`);
  lv.append(icon(LEVEL_ICON[alert.level] || 'ok'), h('span', null, t(levelKey(alert.level))));
  const body = [lv];
  if (proc && proc.path) {
    const p = h('p', 'dlg-path');
    p.append(h('span', 'dlg-k', t('details.path')), h('span', 'dlg-v', proc.path));
    body.push(p);
  }
  body.push(h('h3', 'dlg-sub', t('details.why')));
  const ul = h('ul', 'dlg-reasons');
  const seen = new Set();
  for (const r of alert.reasons || []) {
    if (seen.has(r.code)) continue;
    seen.add(r.code);
    const li = h('li');
    li.append(h('b', null, reasonText(t, r, { lang, country })), h('span', null, reasonHelp(t, r)));
    ul.append(li);
  }
  body.push(ul);
  const actions = [{ label: t('details.close'), value: false, focus: true }];
  if (proc && !proc.protected) actions.push({ label: t('alert.kill'), kind: 'danger', value: true });
  const kill = await openDialog({ title: name, body, actions, cls: 'dlg-details' });
  if (kill) await confirmKill(ctx, proc);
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
