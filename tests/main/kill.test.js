import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const {
  isProtected, selfTree, createKiller, validateKillRequest, createKillHandler,
  buildMacAdminKillShell, macAdminKillAppleScript, canonicalLstart, lstartToEpoch,
} = require('../../src/main/kill.js');

const ENV = { SystemRoot: 'C:\\Windows' };
const S32 = 'C:\\Windows\\System32';

const okRun = (calls, res = {}) => async (cmd, args, opts) => {
  calls.push({ cmd, args, opts });
  return { ok: true, stdout: '', stderr: '', code: 0, timedOut: false, ...res };
};

describe('isProtected', () => {
  it('processi vitali Windows e Mac protetti', () => {
    const win = [
      { pid: 4, name: 'System', path: null },
      { pid: 120, name: 'Registry', path: null },
      { pid: 400, name: 'smss.exe', path: `${S32}\\smss.exe` },
      { pid: 500, name: 'csrss.exe', path: null },
      { pid: 600, name: 'wininit.exe', path: `${S32}\\wininit.exe` },
      { pid: 700, name: 'winlogon.exe', path: `${S32}\\winlogon.exe` },
      { pid: 800, name: 'services.exe', path: `${S32}\\services.exe` },
      { pid: 900, name: 'LSASS.EXE', path: `${S32.toLowerCase()}\\lsass.exe` },
      { pid: 1000, name: 'svchost.exe', path: `${S32}\\svchost.exe` },
      { pid: 1100, name: 'dwm.exe', path: `${S32}\\dwm.exe` },
      { pid: 1200, name: 'explorer.exe', path: 'C:\\Windows\\explorer.exe' },
    ];
    for (const p of win) expect(isProtected(p, 'win32', { env: ENV }), p.name).toBe(true);
    const mac = [
      { pid: 0, name: 'kernel_task', path: null },
      { pid: 1, name: 'launchd', path: '/sbin/launchd' },
      { pid: 150, name: 'WindowServer', path: '/System/Library/PrivateFrameworks/SkyLight.framework/Resources/WindowServer' },
      { pid: 160, name: 'loginwindow', path: '/System/Library/CoreServices/loginwindow.app/Contents/MacOS/loginwindow' },
      { pid: 170, name: 'logd', path: '/usr/libexec/logd' },
    ];
    for (const p of mac) expect(isProtected(p, 'darwin'), p.name).toBe(true);
  });

  it('un nome di sistema fuori dalla sua cartella non è protetto (si può chiudere)', () => {
    expect(isProtected({ pid: 3000, name: 'svchost.exe', path: 'C:\\Users\\a\\AppData\\Local\\Temp\\svchost.exe' }, 'win32', { env: ENV })).toBe(false);
    expect(isProtected({ pid: 3001, name: 'explorer.exe', path: 'C:\\Users\\a\\Downloads\\explorer.exe' }, 'win32', { env: ENV })).toBe(false);
    expect(isProtected({ pid: 3002, name: 'launchd', path: '/Users/a/Downloads/launchd' }, 'darwin')).toBe(false);
    expect(isProtected({ pid: 3003, name: 'chrome.exe', path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' }, 'win32', { env: ENV })).toBe(false);
    expect(isProtected({ pid: 3004, name: 'Safari', path: '/Applications/Safari.app/Contents/MacOS/Safari' }, 'darwin')).toBe(false);
  });

  it('Xtreme Monitor stesso protetto (e i suoi processi figli)', () => {
    const list = [
      { pid: 1, ppid: 0 }, { pid: 500, ppid: 1 }, { pid: 501, ppid: 500 }, { pid: 502, ppid: 501 }, { pid: 600, ppid: 1 },
    ];
    const self = selfTree(list, 500);
    expect([...self].sort()).toEqual([500, 501, 502]);
    expect(isProtected({ pid: 500, name: 'Xtreme Monitor', path: '/Applications/Xtreme Monitor.app/Contents/MacOS/Xtreme Monitor' }, 'darwin', { selfPids: self })).toBe(true);
    expect(isProtected({ pid: 502, name: 'Xtreme Monitor Helper', path: '/x/helper' }, 'darwin', { selfPids: self })).toBe(true);
    expect(isProtected({ pid: 600, name: 'Safari', path: '/Applications/Safari.app/Contents/MacOS/Safari' }, 'darwin', { selfPids: self })).toBe(false);
  });

  it('selfTree con selfStart abbassato del margine: un figlio partito poco prima dell avvio entra, un orfano molto più vecchio no', () => {
    const margin = 2000;
    const appStart = 10000;
    const list = [
      { pid: 500, ppid: 1, startTime: appStart },
      { pid: 501, ppid: 500, startTime: appStart - 1500 }, // processo Chromium partito poco prima
      { pid: 502, ppid: 500, startTime: appStart - 60000 }, // orfano con pid riutilizzato
    ];
    expect([...selfTree(list, 500, appStart)].sort()).toEqual([500]);
    expect([...selfTree(list, 500, appStart - margin)].sort()).toEqual([500, 501]);
  });

  it('selfTree con selfStart: un orfano con il ppid riutilizzato (partito prima dell app) non è dell app (M1)', () => {
    const list = [
      { pid: 500, ppid: 1, startTime: 1000 }, { pid: 501, ppid: 500, startTime: 2000 },
      { pid: 700, ppid: 500, startTime: 10 }, { pid: 701, ppid: 700, startTime: 3000 }, { pid: 502, ppid: 501, startTime: null },
    ];
    expect([...selfTree(list, 500, 1000)].sort()).toEqual([500, 501]);
    expect([...selfTree(list, 500)].sort()).toEqual([500, 501, 502, 700, 701]); // senza selfStart: come prima
  });

  it('pid 0, 1 e 4 sempre protetti', () => {
    for (const pid of [0, 1, 4]) expect(isProtected({ pid, name: 'x', path: '/x' }, 'darwin')).toBe(true);
  });
});

describe('createKiller', () => {
  const CHROME = { pid: 4321, ppid: 1, name: 'chrome.exe', path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', startTime: 1000 };
  const SAFARI = { pid: 4321, ppid: 1, name: 'Safari', path: '/Applications/Safari.app/Contents/MacOS/Safari', startTime: 1000 };
  const getter = (...procs) => async (pid) => procs.find((p) => p.pid === pid) || null;
  // Processo che sparisce dopo la chiusura (died() vero dopo il primo segnale / taskkill).
  const dying = (proc, died) => async (pid) => (!died() && proc.pid === pid ? proc : null);
  const noWait = async () => {};

  it('PID terminato → gone', async () => {
    const calls = [];
    const k = createKiller({ run: okRun(calls), platform: 'win32', getProc: getter(), selfPid: 99, env: ENV });
    expect(await k.kill({ pid: 4321, path: CHROME.path, startTime: 1000 })).toEqual({ ok: false, reason: 'gone' });
    expect(calls).toHaveLength(0);
  });

  it('PID riutilizzato (percorso o ora di avvio diversi) → changed, nessuna chiusura', async () => {
    const calls = [];
    const sigs = [];
    const win = createKiller({ run: okRun(calls), platform: 'win32', getProc: getter(CHROME), selfPid: 99, env: ENV });
    expect(await win.kill({ pid: 4321, path: 'C:\\Altro\\altro.exe', startTime: 1000 })).toEqual({ ok: false, reason: 'changed' });
    expect(await win.kill({ pid: 4321, path: CHROME.path, startTime: 2000 })).toEqual({ ok: false, reason: 'changed' });
    const mac = createKiller({ run: okRun(calls), platform: 'darwin', getProc: getter(SAFARI), selfPid: 99, signal: (p, s) => sigs.push([p, s]) });
    expect(await mac.kill({ pid: 4321, path: SAFARI.path, startTime: 999 })).toEqual({ ok: false, reason: 'changed' });
    expect(await mac.kill({ pid: 4321, path: '/tmp/x', startTime: 1000 }, { force: true })).toEqual({ ok: false, reason: 'changed' });
    expect(calls).toHaveLength(0);
    expect(sigs).toHaveLength(0);
  });

  it('accesso negato → needs_admin', async () => {
    const calls = [];
    const win = createKiller({
      run: okRun(calls, { ok: false, code: 1, stderr: 'ERRORE: impossibile terminare il processo con PID 4321.\r\nMotivo: Accesso negato.' }),
      platform: 'win32', getProc: getter(CHROME), selfPid: 99, env: ENV,
    });
    expect(await win.kill({ pid: 4321, path: CHROME.path, startTime: 1000 })).toEqual({ ok: false, reason: 'needs_admin' });
    const mac = createKiller({
      run: okRun(calls), platform: 'darwin', getProc: getter(SAFARI), selfPid: 99,
      signal: () => { const e = new Error('EPERM'); e.code = 'EPERM'; throw e; },
    });
    expect(await mac.kill({ pid: 4321, path: SAFARI.path, startTime: 1000 })).toEqual({ ok: false, reason: 'needs_admin' });
  });

  it('prima gentile poi force solo se force:true', async () => {
    const calls = [];
    const win = createKiller({ run: okRun(calls), platform: 'win32', getProc: dying(CHROME, () => calls.length > 0), selfPid: 99, env: ENV, sleep: noWait });
    expect(await win.kill({ pid: 4321, path: CHROME.path, startTime: 1000 })).toEqual({ ok: true });
    expect(calls[0].cmd).toBe('taskkill');
    expect(calls[0].args).toEqual(['/PID', '4321']);
    const calls2 = [];
    const winF = createKiller({ run: okRun(calls2), platform: 'win32', getProc: getter(CHROME), selfPid: 99, env: ENV, sleep: noWait });
    expect(await winF.kill({ pid: 4321, path: CHROME.path, startTime: 1000 }, { force: true })).toEqual({ ok: true });
    expect(calls2[0].args).toEqual(['/PID', '4321', '/F']);

    const sigs = [];
    const mac = createKiller({ run: okRun([]), platform: 'darwin', getProc: dying(SAFARI, () => sigs.length > 0), selfPid: 99, sleep: noWait, signal: (p, s) => sigs.push([p, s]) });
    expect(await mac.kill({ pid: 4321, path: SAFARI.path, startTime: 1000 })).toEqual({ ok: true });
    const macF = createKiller({ run: okRun([]), platform: 'darwin', getProc: getter(SAFARI), selfPid: 99, sleep: noWait, signal: (p, s) => sigs.push([p, s]) });
    expect(await macF.kill({ pid: 4321, path: SAFARI.path, startTime: 1000 }, { force: true })).toEqual({ ok: true });
    expect(sigs).toEqual([[4321, 'SIGTERM'], [4321, 'SIGKILL']]);
  });

  it('chiusura gentile ignorata: dopo ~1,5 s ancora vivo → still_running (Windows e Mac)', async () => {
    const waits = [];
    const sleep = async (ms) => { waits.push(ms); };
    const fresh = [];
    const getProc = async (pid, opts) => { fresh.push(opts); return pid === 4321 ? CHROME : null; };
    const win = createKiller({ run: okRun([]), platform: 'win32', getProc, selfPid: 99, env: ENV, sleep });
    expect(await win.kill({ pid: 4321, path: CHROME.path, startTime: 1000 })).toEqual({ ok: false, reason: 'still_running' });
    expect(waits).toEqual([1500]);
    expect(fresh.at(-1)).toEqual({ fresh: true });
    const mac = createKiller({ run: okRun([]), platform: 'darwin', getProc: getter(SAFARI), selfPid: 99, sleep, signal: () => true });
    expect(await mac.kill({ pid: 4321, path: SAFARI.path, startTime: 1000 })).toEqual({ ok: false, reason: 'still_running' });
  });

  it('Windows: taskkill senza /F rifiutato → needs_force', async () => {
    const forced = createKiller({
      run: okRun([], { ok: false, code: 1, stderr: 'ERROR: The process with PID 4321 could not be terminated.\r\nReason: This process can only be terminated forcefully (with /F option).' }),
      platform: 'win32', getProc: getter(CHROME), selfPid: 99, env: ENV, sleep: noWait,
    });
    expect(await forced.kill({ pid: 4321, path: CHROME.path, startTime: 1000 })).toEqual({ ok: false, reason: 'needs_force' });
    // Messaggio non riconosciuto, codice 1, processo ancora vivo → needs_force
    const other = createKiller({ run: okRun([], { ok: false, code: 1, stderr: '???' }), platform: 'win32', getProc: getter(CHROME), selfPid: 99, env: ENV, sleep: noWait });
    expect(await other.kill({ pid: 4321, path: CHROME.path, startTime: 1000 })).toEqual({ ok: false, reason: 'needs_force' });
  });

  it('ora di avvio mancante → changed; nome diverso → changed', async () => {
    const sigs = [];
    const k = createKiller({ run: okRun([]), platform: 'darwin', getProc: getter({ ...SAFARI, startTime: null }), selfPid: 99, sleep: noWait, signal: (p, s) => sigs.push([p, s]) });
    expect(await k.kill({ pid: 4321, path: SAFARI.path, startTime: null }, { force: true })).toEqual({ ok: false, reason: 'changed' });
    const k2 = createKiller({ run: okRun([]), platform: 'darwin', getProc: getter(SAFARI), selfPid: 99, sleep: noWait, signal: (p, s) => sigs.push([p, s]) });
    expect(await k2.kill({ pid: 4321, path: SAFARI.path, startTime: 1000, name: 'Altro' }, { force: true })).toEqual({ ok: false, reason: 'changed' });
    expect(sigs).toHaveLength(0);
    expect(await k2.kill({ pid: 4321, path: SAFARI.path, startTime: 1000, name: 'Safari' }, { force: true })).toEqual({ ok: true });
  });

  it('processo protetto mai chiuso, nemmeno con force (anche l\'app stessa e i suoi figli)', async () => {
    const calls = [];
    const sigs = [];
    const self = { pid: 99, ppid: 1, name: 'Xtreme Monitor', path: '/A/XM', startTime: 5 };
    const child = { pid: 150, ppid: 99, name: 'helper', path: '/A/helper', startTime: 6 };
    const ws = { pid: 140, ppid: 1, name: 'WindowServer', path: '/System/Library/PrivateFrameworks/SkyLight.framework/Resources/WindowServer', startTime: 7 };
    const k = createKiller({ run: okRun(calls), platform: 'darwin', getProc: getter(self, child, ws, { pid: 1, ppid: 0, name: 'launchd', path: '/sbin/launchd', startTime: 1 }), selfPid: 99, signal: (p, s) => sigs.push([p, s]) });
    for (const t of [self, child, ws, { pid: 1, path: '/sbin/launchd', startTime: 1 }]) {
      expect(await k.kill({ pid: t.pid, path: t.path, startTime: t.startTime }, { force: true, admin: true })).toEqual({ ok: false, reason: 'protected' });
    }
    expect(sigs).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  it('orfano con ppid uguale al pid dell app ma partito prima → chiudibile (M1)', async () => {
    const sigs = [];
    const self = { pid: 99, ppid: 1, name: 'Xtreme Monitor', path: '/A/XM', startTime: 5000 };
    const orphan = { pid: 160, ppid: 99, name: 'old', path: '/B/old', startTime: 100 };
    const child = { pid: 150, ppid: 99, name: 'helper', path: '/A/helper', startTime: 6000 };
    const k = createKiller({ run: okRun([]), platform: 'darwin', getProc: getter(self, orphan, child), selfPid: 99, selfStart: 5000,
      sleep: noWait, signal: (p, s) => sigs.push([p, s]) });
    expect(await k.kill({ pid: 150, path: child.path, startTime: 6000 }, { force: true })).toEqual({ ok: false, reason: 'protected' });
    expect(await k.kill({ pid: 160, path: orphan.path, startTime: 100 }, { force: true })).toEqual({ ok: true });
    expect(sigs).toEqual([[160, 'SIGKILL']]);
  });

  it('Mac con admin: una richiesta osascript per chiusura, root ricontrolla lstart; annullata → cancelled', async () => {
    const SAFARI = { pid: 4321, ppid: 1, name: 'Safari', path: '/Applications/Safari.app/Contents/MacOS/Safari', startTime: new Date(2026, 11, 10, 23, 55, 42).getTime() };
    const ST = SAFARI.startTime;
    const calls = [];
    const LS = 'Thu Dec 10 23:55:42 2026   \n';
    const adminRun = (osa) => async (cmd, args, opts) => {
      calls.push({ cmd, args, opts });
      if (cmd === '/usr/bin/env') return { ok: true, stdout: LS, stderr: '', code: 0, timedOut: false };
      return osa;
    };
    const OK = { ok: true, stdout: '', stderr: '', code: 0, timedOut: false };
    const k = createKiller({ run: adminRun(OK), platform: 'darwin', getProc: getter(SAFARI), selfPid: 99, signal: () => { throw new Error('non usato'); } });
    expect(await k.kill({ pid: 4321, path: SAFARI.path, startTime: ST }, { admin: true, force: true })).toEqual({ ok: true });
    expect(calls[0]).toMatchObject({ cmd: '/usr/bin/env', args: ['LC_ALL=C', '/bin/ps', '-o', 'lstart=', '-p', '4321'] });
    expect(calls[1].cmd).toBe('osascript');
    expect(calls[1].args).toEqual(['-e', macAdminKillAppleScript({ pid: 4321, force: true, lstart: 'Thu Dec 10 23:55:42 2026' })]);
    expect(calls[1].args[1]).toBe('do shell script "[ \\"$(LC_ALL=C /bin/ps -o lstart= -p 4321 | /usr/bin/awk \'{print $1,$2,$3,$4,$5}\')\\" = \\"Thu Dec 10 23:55:42 2026\\" ] || { echo XM_CHANGED >&2; exit 3; }; /bin/kill -KILL 4321" with administrator privileges');
    expect(calls[1].opts.timeout).toBeGreaterThanOrEqual(60_000);

    const cancel = createKiller({ run: adminRun({ ok: false, code: 1, stdout: '', stderr: '0:80: execution error: User canceled. (-128)', timedOut: false }),
      platform: 'darwin', getProc: getter(SAFARI), selfPid: 99 });
    expect(await cancel.kill({ pid: 4321, path: SAFARI.path, startTime: ST }, { admin: true })).toEqual({ ok: false, reason: 'cancelled' });
    // pid riutilizzato mentre la richiesta della password era aperta: root non chiude
    const changed = createKiller({ run: adminRun({ ok: false, code: 1, stdout: '', stderr: 'execution error: XM_CHANGED (3)', timedOut: false }),
      platform: 'darwin', getProc: getter(SAFARI), selfPid: 99, signal: () => true });
    expect(await changed.kill({ pid: 4321, path: SAFARI.path, startTime: ST }, { admin: true })).toEqual({ ok: false, reason: 'changed' });
    // lstart letto prima della richiesta diverso dall'ora di avvio mostrata (oltre 1 s) → changed, nessuna richiesta
    calls.length = 0;
    const off = createKiller({ run: adminRun(OK), platform: 'darwin', getProc: getter({ ...SAFARI, startTime: ST + 5000 }), selfPid: 99 });
    expect(await off.kill({ pid: 4321, path: SAFARI.path, startTime: ST + 5000 }, { admin: true, force: true })).toEqual({ ok: false, reason: 'changed' });
    expect(calls.map((c) => c.cmd)).toEqual(['/usr/bin/env']);
  });

  it('script admin Mac: solo valori validati', () => {
    expect(buildMacAdminKillShell({ pid: 50, force: false, lstart: 'Mon Dec 7 01:02:03 2026' })).toMatch(/\/bin\/kill -TERM 50$/);
    for (const bad of [
      { pid: 1, force: false, lstart: 'Mon Dec 7 01:02:03 2026' },
      { pid: '50', force: false, lstart: 'Mon Dec 7 01:02:03 2026' },
      { pid: 50, force: false, lstart: 'Mon Dec 7 01:02:03 2026"; rm -rf /' },
      { pid: 50, force: false, lstart: 'lun 7 dic 01:02:03 2026' },
      { pid: 50, force: false, lstart: '' },
    ]) expect(() => buildMacAdminKillShell(bad), JSON.stringify(bad)).toThrow();
    expect(canonicalLstart('Thu Dec  8 23:55:42 2026   \n')).toBe('Thu Dec 8 23:55:42 2026');
    expect(lstartToEpoch('Thu Dec 8 23:55:42 2026')).toBe(new Date(2026, 11, 8, 23, 55, 42).getTime());
    expect(lstartToEpoch('Xyz Foo 8 23:55:42 2026')).toBe(null);
  });

  it('Mac: processo già terminato al momento del segnale → gone', async () => {
    const k = createKiller({ run: okRun([]), platform: 'darwin', getProc: getter(SAFARI), selfPid: 99,
      signal: () => { const e = new Error('ESRCH'); e.code = 'ESRCH'; throw e; } });
    expect(await k.kill({ pid: 4321, path: SAFARI.path, startTime: 1000 })).toEqual({ ok: false, reason: 'gone' });
  });
});

describe('validazione IPC della chiusura', () => {
  it('scarta valori di tipo sbagliato', () => {
    expect(validateKillRequest({ pid: 10, path: '/x', startTime: 5 }, { force: true })).toEqual({ target: { pid: 10, path: '/x', startTime: 5 }, opts: { force: true, admin: false } });
    expect(validateKillRequest({ pid: 10, path: null, startTime: null })).toEqual({ target: { pid: 10, path: null, startTime: null }, opts: { force: false, admin: false } });
    for (const bad of [null, 5, { pid: 0, path: null, startTime: null }, { pid: -3, path: null, startTime: null }, { pid: 1.5, path: null, startTime: null },
      { pid: '10', path: null, startTime: null }, { pid: 10, path: 3, startTime: null }, { pid: 10, path: null, startTime: '5' }, { pid: 10, path: null, startTime: NaN }]) {
      expect(validateKillRequest(bad), JSON.stringify(bad)).toBe(null);
    }
    expect(validateKillRequest({ pid: 10, path: null, startTime: null }, { force: 'yes' })).toBe(null);
    expect(validateKillRequest({ pid: 10, path: null, startTime: null }, { admin: 1 })).toBe(null);
    expect(validateKillRequest({ pid: 10, path: null, startTime: 5, name: 'a' }).target).toEqual({ pid: 10, path: null, startTime: 5, name: 'a' });
    expect(validateKillRequest({ pid: 10, path: null, startTime: 5, name: 7 })).toBe(null);
  });

  it('la pagina chiude solo pid presenti nell\'ultimo elenco inviato', async () => {
    const killed = [];
    const killer = { kill: async (t, o) => { killed.push([t, o]); return { ok: true }; } };
    const listed = new Map([[10, { path: '/a', startTime: 5 }]]);
    const h = createKillHandler({ killer, getListed: () => listed });
    expect(await h({ pid: 11, path: '/a', startTime: 5 }, {})).toEqual({ ok: false, reason: 'invalid' });
    expect(await h({ pid: 10, path: '/b', startTime: 5 }, {})).toEqual({ ok: false, reason: 'changed' });
    expect(await h({ pid: 10, path: '/a', startTime: 6 }, {})).toEqual({ ok: false, reason: 'changed' });
    expect(await h({ pid: '10', path: '/a', startTime: 5 }, {})).toEqual({ ok: false, reason: 'invalid' });
    expect(killed).toHaveLength(0);
    expect(await h({ pid: 10, path: '/a', startTime: 5 }, { force: true })).toEqual({ ok: true });
    expect(killed).toEqual([[{ pid: 10, path: '/a', startTime: 5 }, { force: true, admin: false }]]);
  });
});
