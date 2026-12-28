import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const {
  createElevator, buildMacLoopShell, appleScriptString, macLoopAppleScript, acquireLock, PAWNIO_PAGE, isWinAdmin,
} = require('../../src/main/elevate.js');

const TOKEN = 'a'.repeat(32);

// Estrae il testo dello script PowerShell e i dati JSON in base64 che contiene.
function decodePs(args) {
  const script = Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');
  const m = /FromBase64String\('([A-Za-z0-9+/=]+)'\)/.exec(script);
  const data = m ? JSON.parse(Buffer.from(m[1], 'base64').toString('utf8')) : null;
  return { script, data };
}

function fakeStore(events) {
  let prefs = { lastView: 'overview', resumeAfterElevate: null };
  return {
    get: () => ({ ...prefs }),
    set: (patch) => { events.push(['store', patch]); prefs = { ...prefs, ...patch }; return { ...prefs }; },
  };
}

describe('elevate Windows', () => {
  it('elevate Windows: salva lastView e chiama Start-Process con -Verb RunAs ed execPath, poi app.quit', async () => {
    const events = [];
    const run = async (cmd, args, opts) => { events.push(['run', cmd, args, opts]); return { ok: true, stdout: 'XM_OK\r\n', stderr: '', code: 0, timedOut: false }; };
    const app = { isPackaged: true, quit: () => events.push(['quit']), getAppPath: () => 'C:\\XM\\resources\\app.asar' };
    const el = createElevator({ run, platform: 'win32', app, store: fakeStore(events), env: {}, execPath: 'C:\\XM\\Xtreme Monitor.exe', now: () => 777 });
    expect(await el.elevate({ view: 'connections' })).toEqual({ ok: true });
    const [, cmd, args] = events[0];
    expect(cmd).toBe('powershell');
    expect(args.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-EncodedCommand']);
    const { script, data } = decodePs(args);
    expect(script).toMatch(/Start-Process -FilePath \$d\.exe .*-Verb RunAs/);
    expect(script).not.toContain('Xtreme Monitor.exe'); // il percorso viaggia solo come dato
    expect(data).toEqual({ exe: 'C:\\XM\\Xtreme Monitor.exe', args: '"--xm-elevated"' });
    expect(events[1]).toEqual(['store', { lastView: 'connections', resumeAfterElevate: { view: 'connections', at: 777 } }]);
    expect(events[2]).toEqual(['quit']);
  });

  it('versione portable: usa PORTABLE_EXECUTABLE_FILE; in sviluppo passa la cartella dell\'app', async () => {
    const seen = [];
    const run = async (cmd, args) => { seen.push(decodePs(args).data); return { ok: true, stdout: 'XM_OK', stderr: '', code: 0, timedOut: false }; };
    const portable = createElevator({ run, platform: 'win32', app: { isPackaged: true, quit() {} }, store: fakeStore([]),
      env: { PORTABLE_EXECUTABLE_FILE: 'D:\\Chiavetta\\XtremeMonitor.exe' }, execPath: 'C:\\Temp\\x\\Xtreme Monitor.exe' });
    await portable.elevate();
    expect(seen[0].exe).toBe('D:\\Chiavetta\\XtremeMonitor.exe');
    const dev = createElevator({ run, platform: 'win32', app: { isPackaged: false, quit() {}, getAppPath: () => 'C:\\src\\Monitor' }, store: fakeStore([]),
      env: {}, execPath: 'C:\\src\\Monitor\\node_modules\\electron\\dist\\electron.exe' });
    await dev.elevate();
    expect(seen[1]).toEqual({ exe: 'C:\\src\\Monitor\\node_modules\\electron\\dist\\electron.exe', args: '"C:\\src\\Monitor" "--xm-elevated"' });
  });

  it('UAC annullato → ok:false reason cancelled, l\'app resta aperta', async () => {
    const events = [];
    const run = async () => ({ ok: false, stdout: 'XM_CANCEL\r\n', stderr: '', code: 1, timedOut: false });
    const app = { isPackaged: true, quit: () => events.push(['quit']) };
    const el = createElevator({ run, platform: 'win32', app, store: fakeStore(events), env: {}, execPath: 'C:\\XM\\XM.exe' });
    expect(await el.elevate({ view: 'processes' })).toEqual({ ok: false, reason: 'cancelled' });
    expect(events).toEqual([]);
    // Senza il marcatore XM_CANCEL non è un annullamento (solo il marcatore dello script fa fede).
    const el2 = createElevator({ run: async () => ({ ok: false, stdout: '', stderr: 'The operation was canceled by the user (1223)', code: 1, timedOut: false }),
      platform: 'win32', app, store: fakeStore(events), env: {}, execPath: 'C:\\XM\\XM.exe' });
    expect(await el2.elevate()).toEqual({ ok: false, reason: 'failed' });
    expect(events).toEqual([]);
  });

  it('UAC accettato ma salvataggio fallito: l\'app si chiude comunque', async () => {
    const events = [];
    const run = async () => ({ ok: true, stdout: 'XM_OK', stderr: '', code: 0, timedOut: false });
    const store = { get: () => ({ lastView: 'overview' }), set: () => { throw new Error('EACCES'); } };
    const el = createElevator({ run, platform: 'win32', app: { isPackaged: true, quit: () => events.push('quit') }, store, env: {}, execPath: 'C:\\XM\\XM.exe' });
    expect(await el.elevate()).toEqual({ ok: true });
    expect(events).toEqual(['quit']);
  });

  it('riprende la sezione dopo il riavvio e cancella il segno', () => {
    const events = [];
    const store = fakeStore(events);
    store.set({ resumeAfterElevate: { view: 'connections', at: 1000 } });
    const el = createElevator({ run: async () => ({}), platform: 'win32', app: {}, store, now: () => 5000 });
    expect(el.consumeResume()).toEqual({ view: 'connections', at: 1000 });
    expect(store.get().resumeAfterElevate).toBe(null);
    expect(el.consumeResume()).toBe(null);
  });
});

describe('Mac: ciclo lsof privilegiato', () => {
  it('lo script di shell contiene solo valori validati', () => {
    const sh = buildMacLoopShell({ uid: 501, appPid: 4242, token: TOKEN });
    const D = `/private/var/tmp/xm-501-${TOKEN}`;
    // Cartella nuova a ogni avvio, creata in modo atomico: mkdir senza -p fallisce su qualsiasi voce esistente.
    expect(sh.startsWith(`/bin/mkdir -m 0711 ${D} || exit 1; `)).toBe(true);
    expect(sh).toContain(`/usr/sbin/chown -h root:wheel ${D}`);
    expect(sh).toContain('while /bin/kill -0 4242 2>/dev/null; do');
    expect(sh).toContain(`/usr/sbin/lsof -nP -i -F pcnPtT > ${D}/lsof.tmp`);
    expect(sh).toContain(`/bin/mv -f ${D}/lsof.tmp ${D}/lsof.txt`);
    expect(sh).not.toMatch(/\brm\b/);
    expect(sh).not.toMatch(/ -p\b/);
    expect(sh).not.toMatch(/\bstat\b/);
    expect(sh).not.toMatch(/\[ /); // nessun controllo separato prima dell'azione
    // Ogni comando con percorso assoluto
    const words = [...sh.matchAll(/(?:^|; |\(|\bdo |\|\| )([a-z]+)\b/g)].map((m) => m[1]);
    expect(words.filter((w) => !['while', 'do', 'done', 'echo', 'exit'].includes(w))).toEqual([]);
    expect(sh).toMatch(/& echo \$!$/);
    for (const bad of [
      { uid: '501', appPid: 4242, token: TOKEN },
      { uid: 501.5, appPid: 4242, token: TOKEN },
      { uid: -1, appPid: 4242, token: TOKEN },
      { uid: 501, appPid: 0, token: TOKEN },
      { uid: 501, appPid: '4242; rm -rf /', token: TOKEN },
      { uid: 501, appPid: 4242, token: 'A'.repeat(32) },
      { uid: 501, appPid: 4242, token: 'a'.repeat(31) },
      { uid: 501, appPid: 4242, token: `${'a'.repeat(31)};` },
      { uid: 501, appPid: 4242, token: `${'a'.repeat(32)}\n` },
    ]) {
      expect(() => buildMacLoopShell(bad), JSON.stringify(bad)).toThrow();
    }
  });

  it('stringa AppleScript: prima le barre rovesciate, poi le virgolette', () => {
    expect(appleScriptString('a"b\\c')).toBe('"a\\"b\\\\c"');
    expect(appleScriptString('\\"')).toBe('"\\\\\\""');
    const as = macLoopAppleScript({ uid: 501, appPid: 4242, token: TOKEN });
    expect(as.startsWith('do shell script "')).toBe(true);
    expect(as.endsWith('" with administrator privileges')).toBe(true);
    // Togliendo l'escape AppleScript si torna esattamente allo script di shell.
    const inner = as.slice('do shell script "'.length, -'" with administrator privileges'.length);
    expect(/(^|[^\\])"/.test(inner.replace(/\\\\/g, ''))).toBe(false); // nessuna virgoletta non protetta
    const unescaped = inner.replace(/\\(.)/g, '$1');
    expect(unescaped).toBe(buildMacLoopShell({ uid: 501, appPid: 4242, token: TOKEN }));
  });

  function macElevator({ files = {}, run, now = () => 100_000 } = {}) {
    const fs = {
      statSync: (p) => { const f = files[p]; if (!f) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); return { mtimeMs: f.mtimeMs, uid: f.uid ?? 0, isFile: () => true }; },
      readFileSync: (p) => { const f = files[p]; if (!f) throw new Error('ENOENT'); return f.text; },
    };
    const calls = [];
    const el = createElevator({
      run: run || (async (cmd, args, opts) => { calls.push({ cmd, args, opts }); return { ok: true, stdout: '9876\n', stderr: '', code: 0, timedOut: false }; }),
      platform: 'darwin', app: {}, store: fakeStore([]), fs, now, uid: 501, appPid: 4242, randomHex: () => TOKEN,
    });
    return { el, calls };
  }

  it('Sblocca tutto avvia il ciclo una volta, l\'app resta aperta', async () => {
    const { el, calls } = macElevator();
    expect(await el.elevate()).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].cmd).toBe('osascript');
    expect(calls[0].args).toEqual(['-e', macLoopAppleScript({ uid: 501, appPid: 4242, token: TOKEN })]);
    expect(calls[0].opts.timeout).toBeGreaterThanOrEqual(60_000);
    expect(el.status()).toMatchObject({ active: true, loopPid: 9876, elevated: false });
  });

  it('password annullata → cancelled', async () => {
    const { el } = macElevator({ run: async () => ({ ok: false, stdout: '', stderr: 'execution error: User canceled. (-128)', code: 1, timedOut: false }) });
    expect(await el.elevate()).toEqual({ ok: false, reason: 'cancelled' });
    expect(el.status().active).toBe(false);
  });

  it('privilegedLsof legge il file fresco; mancante o più vecchio di 15 s → null', async () => {
    const file = `/private/var/tmp/xm-501-${TOKEN}/lsof.txt`;
    const files = { [file]: { mtimeMs: 95_000, text: 'p1\ncfoo\n' } };
    let t = 100_000;
    const { el } = macElevator({ files, now: () => t });
    expect(el.privilegedLsof()).toBe(null); // ciclo non avviato
    await el.elevate();
    expect(el.privilegedLsof()).toBe('p1\ncfoo\n');
    expect(el.status().elevated).toBe(true);
    t = 95_000 + 15_001;
    expect(el.privilegedLsof()).toBe(null);
    expect(el.status().elevated).toBe(false);
    t = 100_000;
    files[file].uid = 501; // non scritto da root: non ci si fida
    expect(el.privilegedLsof()).toBe(null);
    delete files[file];
    expect(el.privilegedLsof()).toBe(null);
  });
});

describe('pawnio', () => {
  it('pagina ufficiale e presenza da caps o registro', async () => {
    expect(PAWNIO_PAGE).toBe('https://pawnio.eu');
    const regCalls = [];
    const reg = async (cmd, args) => { regCalls.push([cmd, args]); return { ok: true, code: 0, stdout: '', stderr: '', timedOut: false }; };
    const fromCaps = createElevator({ run: reg, platform: 'win32', app: {}, store: fakeStore([]), caps: () => ['pawnio'] });
    expect(await fromCaps.pawnio()).toEqual({ installed: true, page: 'https://pawnio.eu' });
    expect(regCalls).toHaveLength(0);
    const fromReg = createElevator({ run: reg, platform: 'win32', app: {}, store: fakeStore([]), caps: () => null });
    expect(await fromReg.pawnio()).toEqual({ installed: true, page: 'https://pawnio.eu' });
    expect(regCalls[0]).toEqual(['reg', ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\PawnIO']]);
    const missing = createElevator({ run: async () => ({ ok: false, code: 1 }), platform: 'win32', app: {}, store: fakeStore([]) });
    expect((await missing.pawnio()).installed).toBe(false);
    const mac = createElevator({ run: reg, platform: 'darwin', app: {}, store: fakeStore([]) });
    expect(await mac.pawnio()).toEqual({ installed: false, page: 'https://pawnio.eu' });
  });
});

describe('acquireLock', () => {
  it('senza --xm-elevated prova una volta sola', async () => {
    let n = 0;
    expect(await acquireLock({ app: { requestSingleInstanceLock: () => { n += 1; return false; } }, argv: [] })).toBe(false);
    expect(n).toBe(1);
  });
  it('con --xm-elevated riprova fino a 20 s finché la vecchia copia libera il blocco', async () => {
    let n = 0;
    const waits = [];
    const app = { requestSingleInstanceLock: () => { n += 1; return n >= 4; } };
    expect(await acquireLock({ app, argv: ['x', '--xm-elevated'], sleep: async (ms) => waits.push(ms) })).toBe(true);
    expect(n).toBe(4);
    let m = 0;
    const never = { requestSingleInstanceLock: () => { m += 1; return false; } };
    expect(await acquireLock({ app: never, argv: ['--xm-elevated'], sleep: async () => {} })).toBe(false);
    expect(m).toBe(81); // 1 + 20000/250
  });
});

describe('isWinAdmin (M7)', () => {
  const runWith = (map, calls) => async (cmd, args) => { calls.push([cmd, ...args]); return map[cmd]; };
  it('whoami /groups con S-1-16-12288 (livello alto) -> vero, senza net session', async () => {
    const calls = [];
    const out = 'Etichetta obbligatoria\\Livello obbligatorio alto  Etichetta  S-1-16-12288\r\n';
    expect(await isWinAdmin(runWith({ whoami: { ok: true, code: 0, stdout: out } }, calls))).toBe(true);
    expect(calls).toEqual([['whoami', '/groups']]);
  });
  it('whoami riuscito con livello medio (S-1-16-8192) -> falso', async () => {
    const calls = [];
    const out = 'Mandatory Label\\Medium Mandatory Level  Label  S-1-16-8192\r\n';
    expect(await isWinAdmin(runWith({ whoami: { ok: true, code: 0, stdout: out } }, calls))).toBe(false);
    expect(calls).toHaveLength(1);
  });
  it('whoami fallito -> si ripiega su net session', async () => {
    const calls = [];
    const r = runWith({ whoami: { ok: false, code: null, stdout: '' }, net: { ok: true, code: 0, stdout: '' } }, calls);
    expect(await isWinAdmin(r)).toBe(true);
    expect(calls.map((c) => c[0])).toEqual(['whoami', 'net']);
    const r2 = runWith({ whoami: { ok: false, code: 1, stdout: '' }, net: { ok: false, code: 2, stdout: '' } }, []);
    expect(await isWinAdmin(r2)).toBe(false);
  });
});
