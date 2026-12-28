import { describe, it, expect, beforeAll, vi } from 'vitest';
import { setupDom, answer, flush } from './dom-env.js';
import { createI18n } from '../../src/renderer/i18n.js';
import { setFormatLocale } from '../../src/renderer/format.js';
import itDict from '../../src/renderer/locales/it.json';
import enDict from '../../src/renderer/locales/en.json';

const { t } = createI18n({ it: itDict, en: enDict }, 'it');
let processes;
let connections;
let dialogs;
let overview;

beforeAll(async () => {
  setupDom({ bodyHeight: 400 });
  setFormatLocale('it', t);
  processes = await import('../../src/renderer/views/processes.js');
  connections = await import('../../src/renderer/views/connections.js');
  dialogs = await import('../../src/renderer/views/dialogs.js');
  overview = await import('../../src/renderer/views/overview.js');
});

const R0 = { level: 0, reasons: [] };
const proc = (pid, extra = {}) => ({
  pid, ppid: 1, name: `app${pid}.exe`, displayName: `App ${pid}`, path: `C:\\Program Files\\App${pid}\\app${pid}.exe`, user: 'Mario',
  cpu: 1, memBytes: 50 * 1024 * 1024, diskSec: null, startTime: 1_700_000_000_000 + pid, company: null, conns: 0,
  sign: { status: 'signed', publisher: 'Example Srl', trusted: true }, protected: false, risk: R0, ...extra,
});
const ipPub = (cc, extra = {}) => ({ scope: 'public', countryCode: cc, countryName: cc, lat: 0, lon: 0, asn: 1, org: 'Example Org', host: null, listed: [], ...extra });
const conn = (i, pid, extra = {}) => ({
  proto: 'tcp', family: 4, localAddr: '192.168.1.2', localPort: 50000 + i, remoteAddr: `203.0.113.${i}`, remotePort: 443,
  state: 'established', pid, ip: ipPub('DE'), risk: R0, ...extra,
});

function makeCtx(state, extra = {}) {
  const toasts = [];
  const nav = [];
  const kills = [];
  const ctx = {
    t, lang: 'it', platform: 'win32', home: 'IT',
    toast: (m) => toasts.push(m),
    unlock: vi.fn(),
    state: () => state,
    navigate: (n, p) => nav.push([n, p]),
    xm: { procs: { icon: async () => null, kill: async (target, opts) => { kills.push([target, opts]); return { ok: true }; } } },
    params: {},
    ...extra,
  };
  return { ctx, toasts, nav, kills };
}

function mount(view, state, extra) {
  const el = document.getElementById('v');
  el.replaceChildren();
  const m = makeCtx(state, extra);
  view.mount(el, m.ctx);
  return { el, ...m };
}

const rowNames = (el) => [...el.querySelectorAll('.vt-row:not([hidden]) .pc-name')].map((n) => n.textContent);
const typeIn = (input, text) => { input.value = text; input.dispatchEvent(new window.Event('input', { bubbles: true })); };

describe('vista Processi', () => {
  it('ricerca per nome e percorso', async () => {
    const procs = [
      proc(10, { displayName: 'Google Chrome', name: 'chrome.exe', path: 'C:\\Program Files\\Google\\Chrome\\chrome.exe' }),
      proc(11, { displayName: 'Spotify', name: 'Spotify.exe', path: 'C:\\Users\\Mario\\AppData\\Roaming\\Spotify\\Spotify.exe' }),
      proc(12, { displayName: 'updater.exe', name: 'updater.exe', path: 'C:\\Users\\Mario\\AppData\\Local\\Temp\\updater.exe' }),
    ];
    const { el } = mount(processes, { procs, conns: [], alerts: [] });
    expect(rowNames(el)).toHaveLength(3);
    const input = el.querySelector('.pv-search');
    typeIn(input, 'chrome');
    expect(rowNames(el)).toEqual(['Google Chrome']);
    typeIn(input, 'appdata\\local\\temp'); // percorso, senza distinzione di maiuscole
    expect(rowNames(el)).toEqual(['updater.exe']);
    typeIn(input, 'SPOTIFY.EXE'); // nome del file
    expect(rowNames(el)).toEqual(['Spotify']);
    typeIn(input, 'zzz');
    expect(rowNames(el)).toEqual([]);
    expect(el.querySelector('.vt-empty').hidden).toBe(false);
    // Funzione pura usata dalla vista.
    expect(processes.filterProcs(procs, '  google ').map((p) => p.pid)).toEqual([10]);
    processes.unmount();
  });

  it('processo protetto: pulsante disattivato con motivo', async () => {
    const procs = [proc(4, { name: 'System', displayName: 'System', path: null, user: 'SYSTEM', protected: true }), proc(20)];
    const { el } = mount(processes, { procs, conns: [], alerts: [] }, { params: { pid: 4, startTime: procs[0].startTime } });
    const panel = el.querySelector('.pd');
    expect(panel.hidden).toBe(false);
    const btn = panel.querySelector('.pd-kill');
    expect(btn.disabled).toBe(true);
    expect(panel.querySelector('.pd-protected').textContent).toBe(t('kill.protected'));
    expect(btn.getAttribute('aria-describedby')).toBe(panel.querySelector('.pd-protected').id);
    processes.unmount();
  });

  it('dalla navigazione: processo selezionato e dettaglio aperto, con motivi e connessioni', () => {
    const bad = proc(30, { displayName: 'updater.exe', sign: { status: 'unsigned', publisher: null, trusted: false }, risk: { level: 2, reasons: [{ code: 'listed_ip', params: {} }] }, conns: 1 });
    const state = { procs: [proc(29), bad], conns: [conn(1, 30, { ip: ipPub('RU', { org: 'Example Hosting' }), risk: { level: 2, reasons: [{ code: 'listed_ip', params: {} }] } })], alerts: [] };
    const { el } = mount(processes, state, { params: { pid: 30, startTime: bad.startTime } });
    expect(el.querySelector('.vt-row[aria-selected="true"] .pc-name').textContent).toBe('updater.exe');
    const panel = el.querySelector('.pd');
    expect(panel.querySelector('.pd-title').textContent).toBe('updater.exe');
    expect(panel.textContent).toContain(t('reason.listed_ip'));
    expect(panel.textContent).toContain(t('reason.listed_ip.help'));
    expect(panel.textContent).toContain('203.0.113.1:443');
    expect(panel.querySelector('.cc-badge').textContent).toBe('RU');
    // Il livello ha sempre icona e testo, non solo il colore.
    const lv = panel.querySelector('.pd-level');
    expect(lv.querySelector('.ico')).not.toBe(null);
    expect(lv.textContent).toContain(t('level.bad'));
    processes.unmount();
  });

  it('chiusura riuscita → riga sparisce al prossimo aggiornamento; changed/gone → messaggio', async () => {
    const a = proc(40, { displayName: 'Blocco note' });
    const b = proc(41, { displayName: 'Calcolatrice' });
    const state = { procs: [a, b], conns: [], alerts: [] };
    const { el, kills, toasts, ctx } = mount(processes, state, { params: { pid: 40, startTime: a.startTime } });
    el.querySelector('.pd-kill').click();
    const text = await answer(t('kill.confirm.ok'));
    expect(text).toContain(t('kill.confirm.body'));
    await flush();
    // Sottotitolo: nome del file, poi il PID in piccolo
    expect(el.querySelector('.pd-file').textContent).toBe(`${a.name}PID 40`);
    expect(el.querySelector('.pd-pid').textContent).toBe('PID 40');
    expect(kills[0]).toEqual([{ pid: 40, path: a.path, startTime: a.startTime, name: a.name }, { force: false, admin: false }]);
    expect(toasts).toContain(t('kill.done', { name: 'Blocco note' }));
    // Riga ancora lì finché non arriva il nuovo elenco
    expect(rowNames(el)).toContain('Blocco note');
    // Dopo la conferma il fuoco torna nel dettaglio (non resta sul corpo della pagina)
    expect(el.querySelector('.pd').contains(document.activeElement)).toBe(true);
    processes.update({ ...state, procs: [b], changed: 'procs' });
    expect(rowNames(el)).toEqual(['Calcolatrice']);
    expect(el.querySelector('.pd').hidden).toBe(true);
    // Il dettaglio si chiude col processo: il fuoco passa alla tabella
    expect(document.activeElement).toBe(el.querySelector('[role="grid"]'));

    // changed → messaggio, il dettaglio resta coerente (nessun processo sbagliato chiuso)
    ctx.xm.procs.kill = async () => ({ ok: false, reason: 'changed' });
    el.querySelector('.vt-row .pc-name').closest('.vt-row').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    el.querySelector('.pd-kill').click();
    await answer(t('kill.confirm.ok'));
    await flush();
    expect(toasts).toContain(t('kill.changed'));
    // gone → messaggio
    ctx.xm.procs.kill = async () => ({ ok: false, reason: 'gone' });
    el.querySelector('.pd-kill').click();
    await answer(t('kill.confirm.ok'));
    await flush();
    expect(toasts).toContain(t('kill.gone'));
    processes.unmount();
  });

  it('testo da processi (nomi con <img onerror>) mostrato come testo', async () => {
    const evil = '<img src=x onerror="window.__pwned=1">';
    const p = proc(50, { name: evil, displayName: evil, path: `C:\\${evil}\\a.exe`, user: evil, company: evil,
      sign: { status: 'signed', publisher: evil, trusted: false }, risk: { level: 2, reasons: [{ code: 'fake_system_name', params: { name: evil } }] } });
    const c = conn(1, 50, { ip: ipPub('DE', { host: evil, org: evil }) });
    const { el } = mount(processes, { procs: [p], conns: [c], alerts: [] }, { params: { pid: 50, startTime: p.startTime } });
    expect(el.querySelector('img[onerror]')).toBe(null);
    expect(el.querySelector('.pc-name').textContent).toBe(evil);
    expect(el.querySelector('.pd-title').textContent).toBe(evil);
    expect(el.querySelector('.pd').textContent).toContain(evil);
    processes.unmount();
    const v = mount(connections, { procs: [p], conns: [c], alerts: [] });
    expect(v.el.querySelector('img[onerror]')).toBe(null);
    expect(v.el.textContent).toContain(evil);
    connections.unmount();
    expect(window.__pwned).toBeUndefined();
  });

  it('filtri per la ripresa dopo «Sblocca tutto»: si leggono e si riapplicano', () => {
    const procs = [proc(60, { displayName: 'Alfa' }), proc(61, { displayName: 'Beta' })];
    const { el } = mount(processes, { procs, conns: [], alerts: [] });
    typeIn(el.querySelector('.pv-search'), 'alf');
    el.querySelector('[data-col="mem"] button').click();
    expect(processes.getFilters()).toEqual({ q: 'alf', sortKey: 'mem', sortDir: 'desc' });
    processes.unmount();
    const again = mount(processes, { procs, conns: [], alerts: [] }, { params: { filters: { q: 'bet', sortKey: 'name', sortDir: 'asc' } } });
    expect(again.el.querySelector('.pv-search').value).toBe('bet');
    expect(rowNames(again.el)).toEqual(['Beta']);
    // Valori non validi ignorati
    processes.unmount();
    const bad = mount(processes, { procs, conns: [], alerts: [] }, { params: { filters: { q: 5, sortKey: 'boh', sortDir: 'x' } } });
    expect(bad.el.querySelector('.pv-search').value).toBe('');
    expect(processes.getFilters().sortKey).toBe('risk');
    processes.unmount();
  });
});

describe('chiusura: esiti e azioni', () => {
  const target = proc(70, { displayName: 'Word' });
  function killCtx(results, extra = {}) {
    const calls = [];
    const toasts = [];
    const ctx = {
      t, lang: 'it', platform: 'darwin', toast: (m) => toasts.push(m), unlock: vi.fn(),
      state: () => ({ elevation: { elevated: false } }),
      xm: { procs: { kill: async (tg, o) => { calls.push(o); return results.shift() || { ok: false, reason: 'failed' }; } } },
      ...extra,
    };
    return { ctx, calls, toasts };
  }

  it('needs_admin sul Mac → «Chiudi come amministratore» con admin:true', async () => {
    const { ctx, calls, toasts } = killCtx([{ ok: false, reason: 'needs_admin' }, { ok: true }]);
    const p = dialogs.confirmKill(ctx, target);
    await answer(t('kill.confirm.ok'));
    await answer(t('kill.admin.mac'));
    expect(await p).toEqual({ ok: true, reason: null });
    expect(calls).toEqual([{ force: false, admin: false }, { force: false, admin: true }]);
    expect(t('kill.admin.mac')).toBe('Chiudi come amministratore');
    expect(toasts).toContain(t('kill.done', { name: 'Word' }));
  });

  it('needs_admin su Windows senza privilegi → propone «Sblocca tutto»', async () => {
    const { ctx, calls } = killCtx([{ ok: false, reason: 'needs_admin' }], { platform: 'win32' });
    const p = dialogs.confirmKill(ctx, target);
    await answer(t('kill.confirm.ok'));
    expect(document.querySelector('dialog[open] .dlg-title').textContent).toBe(t('kill.admin.title', { name: 'Word' }));
    expect(t('kill.admin.title', { name: 'Word' })).toBe('Servono i permessi per chiudere Word');
    await answer(t('kill.unlock'));
    expect(await p).toEqual({ ok: false, reason: 'needs_admin' });
    expect(ctx.unlock).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(1);
  });

  it('needs_admin su Windows già sbloccato → solo il messaggio', async () => {
    const { ctx, toasts } = killCtx([{ ok: false, reason: 'needs_admin' }], { platform: 'win32', state: () => ({ elevation: { elevated: true } }) });
    const p = dialogs.confirmKill(ctx, target);
    await answer(t('kill.confirm.ok'));
    expect(await p).toEqual({ ok: false, reason: 'needs_admin' });
    expect(ctx.unlock).not.toHaveBeenCalled();
    expect(toasts).toContain(t('kill.failed'));
  });

  for (const reason of ['needs_force', 'still_running']) {
    it(`${reason} → seconda conferma «Chiudi forzatamente», poi force:true`, async () => {
      const { ctx, calls } = killCtx([{ ok: false, reason }, { ok: true }]);
      const p = dialogs.confirmKill(ctx, target);
      await answer(t('kill.confirm.ok'));
      const text = await answer(t('kill.force.ok'));
      expect(t('kill.force.ok')).toBe('Chiudi forzatamente');
      expect(text).toContain(t('kill.confirm.body'));
      expect(await p).toEqual({ ok: true, reason: null });
      expect(calls).toEqual([{ force: false, admin: false }, { force: true, admin: false }]);
    });
  }

  it('seconda conferma annullata → nessuna chiusura forzata', async () => {
    const { ctx, calls } = killCtx([{ ok: false, reason: 'needs_force' }]);
    const p = dialogs.confirmKill(ctx, target);
    await answer(t('kill.confirm.ok'));
    await answer(t('kill.confirm.cancel'));
    expect(await p).toEqual({ ok: false, reason: 'cancelled' });
    expect(calls).toHaveLength(1);
  });

  it('cancelled (password annullata) → messaggio tranquillo', async () => {
    const { ctx, toasts } = killCtx([{ ok: false, reason: 'cancelled' }]);
    const p = dialogs.confirmKill(ctx, target);
    await answer(t('kill.confirm.ok'));
    expect(await p).toEqual({ ok: false, reason: 'cancelled' });
    expect(toasts).toEqual([t('kill.cancelled')]);
  });

  it('showDetails non esiste più (sostituito dalla vista Processi)', () => {
    expect(dialogs.showDetails).toBeUndefined();
  });

  it('protetto → nessuna richiesta', async () => {
    const { ctx, calls } = killCtx([]);
    expect(await dialogs.confirmKill(ctx, { ...target, protected: true })).toEqual({ ok: false, reason: 'protected' });
    expect(calls).toHaveLength(0);
  });
});

describe('vista Connessioni', () => {
  const procs = [proc(80, { displayName: 'Chrome' }), proc(81, { displayName: 'AnyDesk', risk: { level: 1, reasons: [{ code: 'remote_access_active', params: {} }] } })];
  const conns = [
    conn(1, 80, { ip: ipPub('US', { host: 'mil04s43-in-f14.1e100.net', org: 'Google LLC' }) }),
    conn(2, 80, { remoteAddr: '192.168.1.1', remotePort: 80, ip: { scope: 'local', countryCode: null, listed: [] } }),
    conn(3, 81, { ip: ipPub('HK', { org: 'Example Networks' }), risk: { level: 1, reasons: [{ code: 'remote_access_active', params: {} }] } }),
    { proto: 'udp', family: 4, localAddr: '0.0.0.0', localPort: 5353, remoteAddr: null, remotePort: null, state: 'listen', pid: 80, ip: null, risk: R0 },
  ];
  const remotes = (el) => [...el.querySelectorAll('.vt-row:not([hidden]) .cc-remote')].map((n) => n.textContent);

  it('colonne: remoto, host, paese con sigla (niente bandiere emoji), proprietario, stato, rischio', () => {
    const { el } = mount(connections, { procs, conns, alerts: [] });
    expect(remotes(el).sort()).toEqual(['203.0.113.1:443', '203.0.113.3:443']); // predefinito: solo internet
    const row = [...el.querySelectorAll('.vt-row')].find((r) => r.textContent.includes('203.0.113.1:443'));
    expect(row.querySelector('.cc-badge').textContent).toBe('US');
    expect(row.textContent).toContain('Stati Uniti');
    expect(row.textContent).toContain('mil04s43-in-f14.1e100.net');
    expect(row.textContent).toContain('Google LLC');
    expect(row.textContent).toContain(t('state.established'));
    expect(/\p{Regional_Indicator}/u.test(el.textContent)).toBe(false);
    const warn = [...el.querySelectorAll('.vt-row')].find((r) => r.textContent.includes('203.0.113.3:443'));
    expect(warn.querySelector('.risk .ico')).not.toBe(null);
    expect(warn.textContent).toContain(t('level.warn'));
    connections.unmount();
  });

  it('filtri: anche locali, per programma, per livello', () => {
    const { el } = mount(connections, { procs, conns, alerts: [] });
    el.querySelector('.cv-scope [data-scope="all"]').click();
    expect(remotes(el)).toHaveLength(4);
    expect(remotes(el)).toContain(t('conns.listen', { port: 5353 }));
    const prog = el.querySelector('.cv-program');
    prog.value = 'AnyDesk';
    prog.dispatchEvent(new window.Event('change', { bubbles: true }));
    expect(remotes(el)).toEqual(['203.0.113.3:443']);
    prog.value = '';
    prog.dispatchEvent(new window.Event('change', { bubbles: true }));
    const lv = el.querySelector('.cv-level');
    lv.value = '1';
    lv.dispatchEvent(new window.Event('change', { bubbles: true }));
    expect(remotes(el)).toEqual(['203.0.113.3:443']);
    expect(connections.getFilters()).toEqual({ q: '', scope: 'all', minLevel: 1, program: '', sortKey: 'risk', sortDir: 'desc' });
    connections.unmount();
  });

  it('livello come sulla mappa: i dubbi sul programma colorano le sue connessioni internet (al massimo da controllare)', () => {
    const p2 = [proc(90, { displayName: 'AnyDesk', risk: { level: 1, reasons: [{ code: 'remote_access_active', params: {} }] } }),
      proc(91, { displayName: 'Malware', risk: { level: 2, reasons: [{ code: 'fake_system_name', params: { name: 'svchost.exe' } }] } })];
    const c2 = [conn(1, 90, { ip: ipPub('HK') }), conn(2, 91, { ip: ipPub('US', { org: 'Fastly' }) })];
    const { el } = mount(connections, { procs: p2, conns: c2, alerts: [] });
    const lv = el.querySelector('.cv-level');
    lv.value = '1';
    lv.dispatchEvent(new window.Event('change', { bubbles: true }));
    expect(remotes(el).sort()).toEqual(['203.0.113.1:443', '203.0.113.2:443']);
    // Nessun rosso senza una prova sulla connessione
    expect(el.querySelector('.vt-row.lv-bad')).toBe(null);
    connections.unmount();
  });

  it('Invio su una connessione apre il programma nella vista Processi', () => {
    const { el, nav } = mount(connections, { procs, conns, alerts: [] });
    const body = el.querySelector('.vt-body');
    body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(nav[0][0]).toBe('processes');
    expect(nav[0][1]).toMatchObject({ pid: expect.any(Number) });
    connections.unmount();
  });
});

describe('Panoramica → Processi', () => {
  it('«Dettagli», «Chiudi il processo» e «Altri avvisi» aprono Processi con il processo scelto', () => {
    const procs = [1, 2, 3].map((pid) => proc(pid, { risk: { level: pid === 1 ? 2 : 1, reasons: [] } }));
    const alerts = [{ pid: 1, level: 2, reasons: [{ code: 'listed_ip', params: {} }] },
      { pid: 2, level: 1, reasons: [{ code: 'unsigned_internet', params: {} }] },
      { pid: 3, level: 1, reasons: [{ code: 'unsigned_internet', params: {} }] }];
    const { el, nav } = mount(overview, { procs, conns: [], alerts, cpuHistory: [] });
    el.querySelector('.alert.lv-bad .btn').click();
    el.querySelector('.alert.lv-warn .btn').click();
    el.querySelector('.alerts-more').click();
    expect(nav).toEqual([
      ['processes', { pid: 1, startTime: procs[0].startTime, kill: true }],
      ['processes', { pid: 2, startTime: procs[1].startTime }],
      ['processes', { pid: 3, startTime: procs[2].startTime, filters: { sortKey: 'risk', sortDir: 'desc' } }],
    ]);
    overview.unmount();
  });
});
