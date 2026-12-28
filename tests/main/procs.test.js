import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { createProcs, displayName } = require('../../src/main/procs.js');

const WIN_DESC = fs.readFileSync(new URL('../fixtures/win-descriptions.txt', import.meta.url), 'utf8');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const fakeSi = (list) => ({ processes: async () => ({ list }) });
const proc = (over = {}) => ({ pid: 10, parentPid: 1, name: 'chrome.exe', path: CHROME, user: 'carlo', cpu: 1.5, memRss: 2048, started: '2026-12-28 10:00:00', ...over });

function fakeRun(calls) {
  return async (cmd, args) => {
    calls.push({ cmd, args });
    const enc = args.includes('-EncodedCommand');
    const text = enc ? Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le') : '';
    if (/Win32_PerfFormattedData/.test(text)) {
      return { ok: true, stdout: JSON.stringify([{ IDProcess: 10, IODataBytesPersec: 5000 }]), stderr: '', code: 0, timedOut: false };
    }
    return { ok: true, stdout: WIN_DESC, stderr: '', code: 0, timedOut: false };
  };
}

describe('displayName', () => {
  it('nome comprensibile Windows dalla descrizione del file', () => {
    const p = { name: 'chrome.exe', path: CHROME };
    expect(displayName(p, { descriptions: { [CHROME]: 'Google Chrome' }, platform: 'win32' })).toBe('Google Chrome');
  });
  it('Mac: nome dal bundle .app nel percorso', () => {
    const p = { name: 'Spotify', path: '/Applications/Spotify.app/Contents/MacOS/Spotify' };
    expect(displayName(p, { descriptions: {}, platform: 'darwin' })).toBe('Spotify');
  });
  it('senza descrizione resta il nome del file senza .exe', () => {
    expect(displayName({ name: 'mytool.exe', path: 'C:\\Tools\\mytool.exe' }, { descriptions: {}, platform: 'win32' })).toBe('mytool');
    expect(displayName({ name: 'x.exe', path: null }, { descriptions: {}, platform: 'win32' })).toBe('x');
  });
});

describe('procs.list', () => {
  it('le descrizioni sono chieste una volta per percorso (cache)', async () => {
    const calls = [];
    const procs = createProcs({ si: fakeSi([proc(), proc({ pid: 11 })]), run: fakeRun(calls), platform: 'win32', getFileIcon: async () => null, now: () => 0 });
    await procs.list();
    await procs.descriptionsReady();
    const a = await procs.list();
    const descCalls = calls.filter((c) => !Buffer.from(c.args[c.args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le').includes('Win32_Perf'));
    expect(descCalls.length).toBe(1);
    expect(a[0].displayName).toBe('Google Chrome');
    expect(a[0]).toMatchObject({ pid: 10, ppid: 1, memBytes: 2048 * 1024, conns: 0, sign: null, protected: false, diskSec: 5000 });
    expect(a[1].diskSec).toBeNull();
  });
  it('percorso con caratteri speciali non finisce nel testo dello script', async () => {
    const calls = [];
    const evil = "C:\\a'; Remove-Item x; '\\b.exe";
    const procs = createProcs({ si: fakeSi([proc({ path: evil })]), run: fakeRun(calls), platform: 'win32', getFileIcon: async () => null, now: () => 0 });
    await procs.list();
    for (const c of calls) {
      const text = Buffer.from(c.args[c.args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');
      expect(text).not.toContain('Remove-Item');
    }
  });
  it('percorso mancante → path:null, nessun errore', async () => {
    const calls = [];
    const procs = createProcs({ si: fakeSi([proc({ pid: 4, name: 'System', path: '', user: '' })]), run: fakeRun(calls), platform: 'win32', getFileIcon: async () => null, now: () => 0 });
    const [p] = await procs.list();
    expect(p.path).toBeNull();
    expect(p.user).toBeNull();
    expect(p.displayName).toBe('System');
  });
  it('Mac: diskSec null e nessuna chiamata a PowerShell', async () => {
    const calls = [];
    const procs = createProcs({ si: fakeSi([proc({ name: 'Spotify', command: 'Spotify', path: '/Applications/Spotify.app/Contents/MacOS' })]), run: fakeRun(calls), platform: 'darwin', getFileIcon: async () => null, now: () => 0, stat: async () => ({ isFile: () => true }) });
    const [p] = await procs.list();
    expect(calls.length).toBe(0);
    expect(p.diskSec).toBeNull();
    expect(p.displayName).toBe('Spotify');
  });
  it('disco ogni 4 s: una sola chiamata nell\'intervallo', async () => {
    const calls = [];
    let t = 0;
    const procs = createProcs({ si: fakeSi([proc({ path: null })]), run: fakeRun(calls), platform: 'win32', getFileIcon: async () => null, now: () => t });
    await procs.list(); t = 2000; await procs.list();
    expect(calls.length).toBe(1);
    t = 4100; await procs.list();
    expect(calls.length).toBe(2);
  });
});

describe('procs.list: Mac, percorso del file reale', () => {
  const folder = '/Applications/Google Chrome.app/Contents/Frameworks/X.framework/Helpers/Helper.app/Contents/MacOS';
  it('cartella in path + nome in command -> percorso completo del file (stat in cache)', async () => {
    const calls = []; let stats = 0;
    const stat = async (p) => { stats++; return { isFile: () => p === `${folder}/Helper` }; };
    const procs = createProcs({ si: fakeSi([proc({ name: 'Helper', command: 'Helper', path: folder })]), run: fakeRun(calls), platform: 'darwin', getFileIcon: async () => null, stat });
    const [p] = await procs.list();
    await procs.list();
    expect(p.path).toBe(`${folder}/Helper`);
    expect(calls).toHaveLength(0);
    expect(stats).toBe(1);
  });
  it('file non trovato -> una chiamata ps per giro, usa comm se assoluto', async () => {
    const calls = [];
    const run = async (cmd, args) => { calls.push({ cmd, args }); return { ok: true, stdout: '  10 /Applications/Creative Cloud/CCXProcess\n  11 launchd\n', stderr: '', code: 0, timedOut: false }; };
    const stat = async () => { throw new Error('ENOENT'); };
    const si = fakeSi([proc({ pid: 10, name: 'Creative Cloud Content Manager.node', command: 'Creative Cloud Content Manager.node', path: '/Applications/Creative Cloud' }), proc({ pid: 11, name: 'launchd', command: 'launchd', path: '/sbin' })]);
    const procs = createProcs({ si, run, platform: 'darwin', getFileIcon: async () => null, stat });
    const list = await procs.list();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({ cmd: 'ps', args: ['-axo', 'pid=,comm='] });
    expect(list[0].path).toBe('/Applications/Creative Cloud/CCXProcess');
    expect(list[1].path).toBe('/sbin'); // comm non assoluto: resta la cartella
  });
});

describe('procs.list: Windows, descrizioni in sottofondo (M3)', () => {
  it('il primo elenco non aspetta le descrizioni: nome del file, poi la descrizione ai giri successivi', async () => {
    const pending = [];
    const run = (cmd, args) => {
      const text = Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');
      if (/Win32_Perf/.test(text)) return Promise.resolve({ ok: true, stdout: '[]', stderr: '', code: 0, timedOut: false });
      return new Promise((res) => pending.push(() => res({ ok: true, stdout: JSON.stringify([{ Path: CHROME, Description: 'Google Chrome', Company: 'Google LLC' }]), stderr: '', code: 0, timedOut: false })));
    };
    const many = Array.from({ length: 60 }, (_, i) => proc({ pid: 100 + i, path: i === 0 ? CHROME : `C:\\T\\p${i}.exe`, name: i === 0 ? 'chrome.exe' : `p${i}.exe` }));
    const procs = createProcs({ si: fakeSi(many), run, platform: 'win32', getFileIcon: async () => null, now: () => 0 });
    const first = await procs.list(); // le descrizioni (3 lotti) sono ancora in attesa
    expect(first[0]).toMatchObject({ displayName: 'chrome', company: null });
    expect(pending.length).toBe(1); // un lotto alla volta, in sottofondo
    const again = await procs.list(); // un secondo giro non rilancia le stesse richieste
    expect(again[0].displayName).toBe('chrome');
    while (pending.length) { pending.shift()(); await new Promise((r) => setTimeout(r, 0)); }
    await procs.descriptionsReady();
    const later = await procs.list();
    expect(later[0]).toMatchObject({ displayName: 'Google Chrome', company: 'Google LLC' });
  });
});

describe('procs.list: Windows, CompanyName e UTF-8', () => {
  it('company dal batch delle descrizioni; script con UTF-8', async () => {
    const calls = [];
    const run = async (cmd, args) => {
      calls.push(args);
      const text = Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');
      if (/Win32_Perf/.test(text)) return { ok: true, stdout: '[]', stderr: '', code: 0, timedOut: false };
      return { ok: true, stdout: JSON.stringify([{ Path: CHROME, Description: 'Google Chrome', Company: 'Google LLC' }]), stderr: '', code: 0, timedOut: false };
    };
    const procs = createProcs({ si: fakeSi([proc()]), run, platform: 'win32', getFileIcon: async () => null, now: () => 0 });
    await procs.list();
    await procs.descriptionsReady();
    const [p] = await procs.list();
    expect(p.company).toBe('Google LLC');
    for (const a of calls) expect(Buffer.from(a[a.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le').startsWith('[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;')).toBe(true);
  });
  it('Mac: company null', async () => {
    const procs = createProcs({ si: fakeSi([proc({ command: 'x', path: '/usr/bin' })]), run: fakeRun([]), platform: 'darwin', getFileIcon: async () => null, stat: async () => ({ isFile: () => true }) });
    expect((await procs.list())[0].company).toBeNull();
  });
});

describe('procs.snapshot', () => {
  it('lettura leggera con percorso e ora di avvio uguali a list(), senza PowerShell', async () => {
    const calls = [];
    const procs = createProcs({ si: fakeSi([proc()]), run: fakeRun(calls), platform: 'win32', getFileIcon: async () => null });
    const snap = await procs.snapshot();
    expect(calls).toHaveLength(0);
    const [full] = await procs.list();
    expect(snap).toEqual([{ pid: 10, ppid: 1, name: 'chrome.exe', path: CHROME, startTime: full.startTime }]);
    expect(full.path).toBe(CHROME);
  });
});

describe('procs.icon', () => {
  const okIcon = (url = 'data:image/png;base64,AA') => ({ isEmpty: () => false, toDataURL: () => url });

  it('data URL in cache, null su errore o percorso nullo', async () => {
    let n = 0;
    const getFileIcon = async (p) => { n++; if (p === 'C:\\bad.exe') throw new Error('x'); return okIcon(); };
    const procs = createProcs({ si: fakeSi([proc(), proc({ pid: 11, path: 'C:\\bad.exe', name: 'bad.exe' })]), run: fakeRun([]), platform: 'win32', getFileIcon });
    await procs.list();
    expect(await procs.icon(CHROME)).toBe('data:image/png;base64,AA');
    expect(await procs.icon(CHROME)).toBe('data:image/png;base64,AA');
    expect(n).toBe(1);
    expect(await procs.icon('C:\\bad.exe')).toBeNull();
    expect(await procs.icon(null)).toBeNull();
  });

  it('solo percorsi dell\'ultimo elenco, confrontati esattamente', async () => {
    const asked = [];
    const getFileIcon = async (p) => { asked.push(p); return okIcon(); };
    const procs = createProcs({ si: fakeSi([proc()]), run: fakeRun([]), platform: 'win32', getFileIcon });
    expect(await procs.icon(CHROME)).toBeNull(); // nessun elenco ancora
    await procs.list();
    expect(await procs.icon('C:\\Windows\\System32\\cmd.exe')).toBeNull(); // sconosciuto
    expect(await procs.icon(CHROME.toUpperCase())).toBeNull(); // non identico
    expect(await procs.icon(CHROME)).toBe('data:image/png;base64,AA');
    expect(asked).toEqual([CHROME]);
  });

  it('Windows: percorsi UNC rifiutati anche se in elenco (niente autenticazione SMB verso altri computer)', async () => {
    const asked = [];
    const getFileIcon = async (p) => { asked.push(p); return okIcon(); };
    const unc = '\\\\evil-host\\share\\x.exe';
    const fwd = '//evil-host/share/x.exe';
    const procs = createProcs({ si: fakeSi([proc({ path: unc }), proc({ pid: 12, path: fwd })]), run: fakeRun([]), platform: 'win32', getFileIcon });
    await procs.list();
    expect(await procs.icon(unc)).toBeNull();
    expect(await procs.icon(fwd)).toBeNull();
    expect(asked).toEqual([]);
  });

  it('memoria delle icone limitata (LRU)', async () => {
    const list = Array.from({ length: 620 }, (_, i) => proc({ pid: 100 + i, name: `p${i}.exe`, path: `C:\\Apps\\p${i}.exe` }));
    const procs = createProcs({ si: fakeSi(list), run: fakeRun([]), platform: 'win32', getFileIcon: async () => okIcon() });
    await procs.list();
    for (const p of list) await procs.icon(p.path);
    expect(procs.iconCacheSize()).toBeLessThanOrEqual(procs.ICON_CACHE_MAX);
    expect(procs.ICON_CACHE_MAX).toBe(500);
  });

  it('Mac: icona del pacchetto .app; i programmi fuori da un .app non hanno icona (resta quella generica)', async () => {
    const asked = [];
    // Sul Mac getFileIcon dà la stessa icona generica per ogni .app: si usa la miniatura di Quick Look.
    const getFileIcon = async () => { throw new Error('non usato sul Mac'); };
    const getThumbnail = async (p, size) => { asked.push(p); expect(size).toEqual({ width: 32, height: 32 }); return okIcon('data:image/png;base64,BB'); };
    const helper = '/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Helpers/Google Chrome Helper (Renderer).app/Contents/MacOS/Google Chrome Helper (Renderer)';
    const paths = [helper, '/Applications/Slack.app/Contents/MacOS/Slack', '/usr/libexec/logd'];
    const procs = createProcs({ si: fakeSi(paths.map((path, i) => proc({ pid: 20 + i, name: `m${i}`, path }))), run: fakeRun([]), platform: 'darwin', getFileIcon, getThumbnail });
    await procs.list();
    expect(await procs.icon(helper)).toBe('data:image/png;base64,BB');
    expect(await procs.icon(paths[1])).toBe('data:image/png;base64,BB');
    expect(asked).toEqual(['/Applications/Google Chrome.app', '/Applications/Slack.app']);
    expect(await procs.icon('/usr/libexec/logd')).toBeNull();
    expect(asked).toHaveLength(2);
  });
});
