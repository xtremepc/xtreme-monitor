import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { assess, connKey, isTrustedPublisher, isRemoteAccessTool } = require('../../src/main/risk.js');

const WENV = {
  SystemRoot: 'C:\\Windows',
  TEMP: 'C:\\Users\\x\\AppData\\Local\\Temp',
  LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local',
  USERPROFILE: 'C:\\Users\\x',
};
const MENV = { HOME: '/Users/x' };

const SIGNED_GOOGLE = { status: 'signed', publisher: 'Google LLC', trusted: true };
const SIGNED_MS = { status: 'signed', publisher: 'Microsoft Corporation', trusted: true };
const UNSIGNED = { status: 'unsigned', publisher: null, trusted: false };
const ADHOC = { status: 'unsigned', adhoc: true, publisher: null, trusted: false };
const UNKNOWN = { status: 'unknown', publisher: null, trusted: false };

let nextPid = 100;
const proc = (over = {}) => ({ pid: nextPid++, ppid: 1, name: 'x.exe', displayName: 'x', path: null, user: 'x', cpu: 0, memBytes: 0, diskSec: null, startTime: null, conns: 0, sign: null, protected: false, ...over });
const conn = (pid, over = {}) => ({ proto: 'tcp', family: 4, localAddr: '192.168.1.5', localPort: 50000, remoteAddr: '93.184.216.34', remotePort: 443, state: 'established', pid, ...over });

// ipinfo finto: 'listed' per indirizzo, scope dedotto dal primo numero.
function fakeIpinfo(listedMap = {}) {
  return {
    lookup(ip) {
      const local = /^(10\.|192\.168\.|127\.|::1|fe80)/.test(ip);
      return { scope: ip.startsWith('127.') || ip === '::1' ? 'loopback' : local ? 'local' : 'public', countryCode: 'US', countryName: 'United States', lat: null, lon: null, asn: null, org: null, host: null, listed: listedMap[ip] || [] };
    },
  };
}
const win = (procs, conns, listed, extra = {}) => assess({ procs, conns, ipinfo: fakeIpinfo(listed), platform: 'win32', env: WENV, ...extra });
const mac = (procs, conns, listed, extra = {}) => assess({ procs, conns, ipinfo: fakeIpinfo(listed), platform: 'darwin', env: MENV, ...extra });
const codes = (r) => r.reasons.map((x) => x.code);

describe('assess: casi normali (mai falsi allarmi)', () => {
  it('svchost in System32 con connessioni -> normale', () => {
    const p = proc({ name: 'svchost.exe', path: 'C:\\Windows\\System32\\svchost.exe', sign: UNKNOWN });
    const r = win([p], [conn(p.pid), conn(p.pid, { remotePort: 80 })]);
    expect(r.byPid.get(p.pid)).toEqual({ level: 0, reasons: [] });
    expect(r.alerts).toEqual([]);
  });

  it('svchost in SysWOW64 e SystemRoot diverso da C: -> normale', () => {
    const p = proc({ name: 'SVCHOST.EXE', path: 'd:\\windows\\syswow64\\svchost.exe' });
    const r = assess({ procs: [p], conns: [conn(p.pid)], ipinfo: fakeIpinfo(), platform: 'win32', env: { ...WENV, SystemRoot: 'D:\\Windows' } });
    expect(r.byPid.get(p.pid).level).toBe(0);
  });

  it('Chrome firmato Google -> normale anche con 200 connessioni', () => {
    const p = proc({ name: 'chrome.exe', path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', sign: SIGNED_GOOGLE });
    const conns = Array.from({ length: 200 }, (_, i) => conn(p.pid, { localPort: 50000 + i, remoteAddr: `142.250.${i % 250}.1` }));
    const r = win([p], conns);
    expect(r.byPid.get(p.pid).level).toBe(0);
    expect(r.alerts).toEqual([]);
  });

  it('Chrome firmato con porta 4444 -> nessun motivo debole', () => {
    const p = proc({ name: 'chrome.exe', path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', sign: SIGNED_GOOGLE });
    const r = win([p], [conn(p.pid, { remotePort: 4444 })]);
    expect(r.byPid.get(p.pid).level).toBe(0);
  });

  it('OneDrive firmato in AppData\\Local\\Microsoft -> normale', () => {
    const p = proc({ name: 'OneDrive.exe', path: 'C:\\Users\\x\\AppData\\Local\\Microsoft\\OneDrive\\OneDrive.exe', sign: SIGNED_MS });
    const r = win([p], [conn(p.pid), conn(p.pid, { localAddr: '0.0.0.0', localPort: 5000, remoteAddr: null, remotePort: null, state: 'listen' })]);
    expect(r.byPid.get(p.pid).level).toBe(0);
  });

  it('firma unknown (timeout) -> nessun motivo di firma, anche in Temp', () => {
    const inTemp = proc({ name: 'tool.exe', path: 'C:\\Users\\x\\AppData\\Local\\Temp\\tool.exe', sign: UNKNOWN });
    const elsewhere = proc({ name: 'app.exe', path: 'C:\\Program Files\\App\\app.exe', sign: UNKNOWN });
    const unchecked = proc({ name: 'app2.exe', path: 'C:\\Program Files\\App2\\app2.exe', sign: null });
    const r = win([inTemp, elsewhere, unchecked], [conn(inTemp.pid), conn(elsewhere.pid), conn(unchecked.pid)]);
    for (const p of [inTemp, elsewhere, unchecked]) expect(r.byPid.get(p.pid).level).toBe(0);
  });

  it('processo Apple in /System -> normale', () => {
    const p = proc({ name: 'mDNSResponder', path: '/usr/sbin/mDNSResponder', sign: { status: 'signed', publisher: 'Apple', trusted: true } });
    const q = proc({ name: 'ControlCenter', path: '/System/Library/CoreServices/ControlCenter.app/Contents/MacOS/ControlCenter', sign: UNKNOWN });
    const r = mac([p, q], [conn(p.pid), conn(q.pid, { remotePort: 5223 })]);
    expect(r.byPid.get(p.pid).level).toBe(0);
    expect(r.byPid.get(q.pid).level).toBe(0);
  });

  it('processo senza firma in /usr/libexec e /System (percorsi di sistema Mac) -> normale', () => {
    const p = proc({ name: 'rapportd', path: '/usr/libexec/rapportd', sign: UNSIGNED });
    const r = mac([p], [conn(p.pid)]);
    expect(r.byPid.get(p.pid).level).toBe(0);
  });

  it('connessione verso IP locale -> mai motivi, nemmeno con porta strana e programma non firmato', () => {
    const p = proc({ name: 'evil.exe', path: 'C:\\Users\\x\\AppData\\Local\\Temp\\evil.exe', sign: UNSIGNED });
    const conns = [conn(p.pid, { remoteAddr: '192.168.1.20', remotePort: 4444 }), conn(p.pid, { remoteAddr: '127.0.0.1', remotePort: 31337 }), conn(p.pid, { remoteAddr: '::1', remotePort: 1337 })];
    const r = win([p], conns, { '192.168.1.20': ['spamhaus-drop'] });
    expect(r.byPid.get(p.pid)).toEqual({ level: 0, reasons: [] });
    for (const c of conns) expect(r.byConn.get(connKey(c))).toEqual({ level: 0, reasons: [] });
  });

  it('Steam e Teams firmati con connessioni -> normali', () => {
    const steam = proc({ name: 'steam.exe', path: 'C:\\Program Files (x86)\\Steam\\steam.exe', sign: { status: 'signed', publisher: 'Valve Corp.', trusted: true } });
    const teams = proc({ name: 'ms-teams.exe', path: 'C:\\Program Files\\WindowsApps\\MSTeams\\ms-teams.exe', sign: SIGNED_MS });
    const r = win([steam, teams], [conn(steam.pid, { remotePort: 27036 }), conn(teams.pid)]);
    expect(r.alerts).toEqual([]);
  });

  it('un programma senza connessioni non da mai motivi di rete', () => {
    const p = proc({ name: 'tool.exe', path: 'C:\\Users\\x\\Downloads\\tool.exe', sign: UNSIGNED });
    expect(win([p], []).byPid.get(p.pid).level).toBe(0);
  });

  it('connessione solo in ascolto (nessun remoto) non e "verso internet"', () => {
    const p = proc({ name: 'tool.exe', path: 'C:\\Users\\x\\Downloads\\tool.exe', sign: UNSIGNED });
    const r = win([p], [conn(p.pid, { localAddr: '127.0.0.1', remoteAddr: null, remotePort: null, state: 'listen' })]);
    expect(r.byPid.get(p.pid).level).toBe(0);
  });
});

describe('assess: sospetti (livello 2)', () => {
  it('svchost.exe in AppData\\Local\\Temp -> fake_system_name', () => {
    const p = proc({ name: 'svchost.exe', path: 'C:\\Users\\x\\AppData\\Local\\Temp\\svchost.exe', sign: SIGNED_MS });
    const r = win([p], []);
    expect(r.byPid.get(p.pid).level).toBe(2);
    expect(codes(r.byPid.get(p.pid))).toContain('fake_system_name');
    expect(r.alerts[0]).toMatchObject({ pid: p.pid, level: 2 });
  });

  it('lsass.exe fuori posto, anche con maiuscole diverse', () => {
    const p = proc({ name: 'LSASS.EXE', path: 'C:\\ProgramData\\lsass.exe' });
    expect(win([p], []).byPid.get(p.pid).level).toBe(2);
  });

  it('connessione verso IP in lista -> sospetto con listed_ip e nome lista', () => {
    const p = proc({ name: 'app.exe', path: 'C:\\Program Files\\App\\app.exe', sign: SIGNED_GOOGLE });
    const c = conn(p.pid, { remoteAddr: '203.0.113.9' });
    const r = win([p], [c], { '203.0.113.9': ['spamhaus-drop', 'ipsum-5'] });
    const risk = r.byPid.get(p.pid);
    expect(risk.level).toBe(2);
    const reason = risk.reasons.find((x) => x.code === 'listed_ip');
    expect(reason.params.lists).toEqual(['spamhaus-drop', 'ipsum-5']);
    expect(reason.params.ip).toBe('203.0.113.9');
    expect(r.byConn.get(connKey(c)).level).toBe(2);
  });

  it('non firmato in Temp con connessione pubblica -> unsigned_temp_internet', () => {
    const p = proc({ name: 'setup.exe', path: 'C:\\Users\\x\\AppData\\Local\\Temp\\setup.exe', sign: UNSIGNED });
    const r = win([p], [conn(p.pid)]);
    expect(r.byPid.get(p.pid).level).toBe(2);
    expect(codes(r.byPid.get(p.pid))).toEqual(['unsigned_temp_internet']);
    expect(r.byPid.get(p.pid).reasons[0].params.folder).toBe('temp');
  });

  it('non firmato in Downloads con connessione pubblica -> folder downloads', () => {
    const p = proc({ name: 'setup.exe', path: 'C:\\Users\\x\\Downloads\\setup.exe', sign: UNSIGNED });
    const r = win([p], [conn(p.pid)]);
    expect(r.byPid.get(p.pid).reasons[0]).toMatchObject({ code: 'unsigned_temp_internet', params: { folder: 'downloads' } });
  });

  it('Mac: non firmato in /private/var/folders con internet -> sospetto', () => {
    const p = proc({ name: 'dropper', path: '/private/var/folders/ab/cd/T/dropper', sign: UNSIGNED });
    const r = mac([p], [conn(p.pid)]);
    expect(r.byPid.get(p.pid).level).toBe(2);
  });

  it('un tor_exit da solo non e livello 2', () => {
    const p = proc({ name: 'app.exe', path: 'C:\\Program Files\\App\\app.exe', sign: SIGNED_GOOGLE });
    const r = win([p], [conn(p.pid, { remoteAddr: '198.51.100.7' })], { '198.51.100.7': ['tor-exit'] });
    expect(r.byPid.get(p.pid).level).toBe(1);
    expect(codes(r.byPid.get(p.pid))).toEqual(['tor_exit']);
  });
});

describe('assess: da controllare (livello 1)', () => {
  it('AnyDesk firmato con connessione -> da controllare, non sospetto', () => {
    const p = proc({ name: 'AnyDesk.exe', path: 'C:\\Program Files (x86)\\AnyDesk\\AnyDesk.exe', sign: { status: 'signed', publisher: 'philandro Software GmbH', trusted: false } });
    const r = win([p], [conn(p.pid)]);
    expect(r.byPid.get(p.pid).level).toBe(1);
    expect(codes(r.byPid.get(p.pid))).toEqual(['remote_access_active']);
  });

  it('TeamViewer firmato da editore fidato resta da controllare quando connesso', () => {
    const p = proc({ name: 'TeamViewer.exe', path: 'C:\\Program Files\\TeamViewer\\TeamViewer.exe', sign: { status: 'signed', publisher: 'TeamViewer Germany GmbH', trusted: true } });
    expect(win([p], [conn(p.pid)]).byPid.get(p.pid).level).toBe(1);
  });

  it('AnyDesk senza connessioni -> normale', () => {
    const p = proc({ name: 'AnyDesk.exe', path: 'C:\\Program Files (x86)\\AnyDesk\\AnyDesk.exe' });
    expect(win([p], []).byPid.get(p.pid).level).toBe(0);
  });

  it('porta 4444 verso IP pubblico -> suspicious_port (livello 1)', () => {
    const p = proc({ name: 'app.exe', path: 'C:\\Program Files\\App\\app.exe', sign: UNKNOWN });
    const c = conn(p.pid, { remotePort: 4444 });
    const r = win([p], [c]);
    expect(r.byPid.get(p.pid).level).toBe(1);
    expect(r.byPid.get(p.pid).reasons[0]).toMatchObject({ code: 'suspicious_port', params: { port: 4444 } });
    expect(r.byConn.get(connKey(c)).level).toBe(1);
  });

  it('non firmato con internet (senza altri indizi) -> unsigned_internet', () => {
    const p = proc({ name: 'app.exe', path: 'C:\\Program Files\\App\\app.exe', sign: UNSIGNED });
    const r = win([p], [conn(p.pid)]);
    expect(codes(r.byPid.get(p.pid))).toEqual(['unsigned_internet']);
    expect(r.byPid.get(p.pid).level).toBe(1);
  });

  it('in ascolto su tutte le interfacce da cartella utente, non firmato -> public_listener_user_dir', () => {
    const p = proc({ name: 'srv.exe', path: 'C:\\Users\\x\\AppData\\Roaming\\srv\\srv.exe', sign: UNSIGNED });
    const r = win([p], [conn(p.pid, { localAddr: '0.0.0.0', localPort: 8080, remoteAddr: null, remotePort: null, state: 'listen' })]);
    expect(r.byPid.get(p.pid).level).toBe(1);
    expect(codes(r.byPid.get(p.pid))).toEqual(['public_listener_user_dir']);
  });

  it('in ascolto su tutte le interfacce da cartella utente, firmato da fidato -> niente', () => {
    const p = proc({ name: 'Spotify.exe', path: 'C:\\Users\\x\\AppData\\Roaming\\Spotify\\Spotify.exe', sign: { status: 'signed', publisher: 'Spotify AB', trusted: true } });
    const r = win([p], [conn(p.pid, { localAddr: '::', localPort: 57621, remoteAddr: null, remotePort: null, state: 'listen' })]);
    expect(r.byPid.get(p.pid).level).toBe(0);
  });

  it('in ascolto solo su localhost da cartella utente -> niente', () => {
    const p = proc({ name: 'srv.exe', path: 'C:\\Users\\x\\AppData\\Roaming\\srv\\srv.exe', sign: UNSIGNED });
    const r = win([p], [conn(p.pid, { localAddr: '127.0.0.1', localPort: 8080, remoteAddr: null, remotePort: null, state: 'listen' })]);
    expect(r.byPid.get(p.pid).level).toBe(0);
  });
});

describe('assess: regole generali', () => {
  it('livello del programma = massimo tra i suoi motivi e quelli delle sue connessioni', () => {
    const p = proc({ name: 'app.exe', path: 'C:\\Program Files\\App\\app.exe', sign: UNSIGNED });
    const c1 = conn(p.pid, { remotePort: 4444 });
    const c2 = conn(p.pid, { remoteAddr: '203.0.113.9', localPort: 50001 });
    const r = win([p], [c1, c2], { '203.0.113.9': ['feodo'] });
    expect(r.byConn.get(connKey(c1)).level).toBe(1);
    expect(r.byConn.get(connKey(c2)).level).toBe(2);
    expect(r.byPid.get(p.pid).level).toBe(2);
    expect(codes(r.byPid.get(p.pid))).toEqual(expect.arrayContaining(['unsigned_internet', 'suspicious_port', 'listed_ip']));
  });

  it('firmato fidato puo comunque avere listed_ip ma non motivi deboli', () => {
    const p = proc({ name: 'chrome.exe', path: 'C:\\Users\\x\\AppData\\Local\\Temp\\chrome.exe', sign: SIGNED_GOOGLE });
    const r = win([p], [conn(p.pid, { remotePort: 4444 }), conn(p.pid, { remoteAddr: '203.0.113.9', localPort: 50002 })], { '203.0.113.9': ['ipsum-5'] });
    expect(codes(r.byPid.get(p.pid))).toEqual(['listed_ip']);
  });

  it('alerts ordinati per livello decrescente e con solo livello >= 1', () => {
    const a = proc({ name: 'a.exe', path: 'C:\\Program Files\\A\\a.exe', sign: UNSIGNED });
    const b = proc({ name: 'b.exe', path: 'C:\\Users\\x\\Downloads\\b.exe', sign: UNSIGNED });
    const c = proc({ name: 'c.exe', path: 'C:\\Program Files\\C\\c.exe', sign: SIGNED_MS });
    const r = win([a, b, c], [conn(a.pid), conn(b.pid), conn(c.pid)]);
    expect(r.alerts.map((x) => [x.pid, x.level])).toEqual([[b.pid, 2], [a.pid, 1]]);
    expect(r.byPid.get(c.pid).level).toBe(0);
  });

  it('connessioni senza pid o con pid sconosciuto non rompono nulla', () => {
    const r = win([], [conn(null, { remotePort: 4444 }), conn(9999)]);
    expect(r.alerts).toEqual([]);
  });

  it('non modifica gli oggetti di ipinfo', () => {
    const shared = { scope: 'public', countryCode: 'US', countryName: 'United States', lat: null, lon: null, asn: null, org: null, host: null, listed: ['ipsum-5'] };
    Object.freeze(shared); Object.freeze(shared.listed);
    const p = proc({ name: 'a.exe', path: 'C:\\Program Files\\A\\a.exe', sign: UNSIGNED });
    expect(() => assess({ procs: [p], conns: [conn(p.pid)], ipinfo: { lookup: () => shared }, platform: 'win32', env: WENV })).not.toThrow();
  });
});

describe('assess: il programma stesso (Ruling A)', () => {
  const selfDir = 'C:\\Users\\x\\AppData\\Local\\Temp\\XtremeMonitor';
  const self = () => proc({ pid: 500, ppid: 1, name: 'Xtreme Monitor.exe', path: `${selfDir}\\Xtreme Monitor.exe`, sign: UNSIGNED });
  const extra = { selfPid: 500, selfDir };

  it('il processo dell app, non firmato in Temp con internet -> normale', () => {
    const p = self();
    const r = win([p], [conn(p.pid), conn(p.pid, { remotePort: 4444 })], {}, extra);
    expect(r.byPid.get(500)).toEqual({ level: 0, reasons: [] });
    expect(r.alerts).toEqual([]);
  });
  it('un figlio (e nipote) dell app -> normale, anche fuori dalla cartella', () => {
    const p = self();
    const kid = proc({ pid: 501, ppid: 500, name: 'helper.exe', path: 'C:\\Users\\x\\Downloads\\h.exe', sign: UNSIGNED });
    const grand = proc({ pid: 502, ppid: 501, name: 'g.exe', path: 'C:\\Users\\x\\Downloads\\g.exe', sign: UNSIGNED });
    const r = win([p, kid, grand], [conn(500), conn(501), conn(502)], {}, extra);
    expect(r.alerts).toEqual([]);
  });
  it('un programma dentro la cartella dell app -> normale; fuori no', () => {
    const inside = proc({ name: 'Xtreme Radio.exe', path: `${selfDir}\\sub\\radio.exe`, sign: UNSIGNED });
    const outside = proc({ name: 'o.exe', path: 'C:\\Users\\x\\Downloads\\o.exe', sign: UNSIGNED });
    const r = win([inside, outside], [conn(inside.pid), conn(outside.pid)], {}, extra);
    expect(r.byPid.get(inside.pid).level).toBe(0);
    expect(r.byPid.get(outside.pid).level).toBe(2);
  });
  it('CompanyName Xtreme Pc (senza maiuscole) -> normale; altro nome no', () => {
    // Si puo falsificare: accettato (vedi risk.js).
    const a = proc({ name: 'r.exe', path: 'C:\\Users\\x\\Downloads\\r.exe', sign: UNSIGNED, company: 'XTREME PC S.A.S. DI FERRERO CARLO & C.' });
    const b = proc({ name: 'r2.exe', path: 'C:\\Users\\x\\Downloads\\r2.exe', sign: UNSIGNED, company: 'Xtreme Pc' });
    const r = win([a, b], [conn(a.pid), conn(b.pid)]);
    expect(r.byPid.get(a.pid).level).toBe(0);
    expect(r.byPid.get(b.pid).level).toBe(2);
  });
  it('listed_ip scatta comunque per il processo dell app', () => {
    const p = self();
    const r = win([p], [conn(500, { remoteAddr: '203.0.113.9' })], { '203.0.113.9': ['feodo'] }, extra);
    expect(codes(r.byPid.get(500))).toEqual(['listed_ip']);
    expect(r.byPid.get(500).level).toBe(2);
  });
});

describe('assess: Mac, percorsi reali e firme ad hoc (Ruling B/C)', () => {
  it('binario direttamente in /usr/bin e in /bin senza firma -> posizione di sistema, normale', () => {
    const a = proc({ name: 'curl', path: '/usr/bin/curl', sign: UNSIGNED });
    const b = proc({ name: 'sh', path: '/bin/sh', sign: UNSIGNED });
    const r = mac([a, b], [conn(a.pid), conn(b.pid)]);
    expect(r.alerts).toEqual([]);
  });
  it('/usr/binx/x non e di sistema', () => {
    const a = proc({ name: 'x', path: '/usr/binx/x', sign: UNSIGNED });
    expect(mac([a], [conn(a.pid)]).byPid.get(a.pid).level).toBe(1);
  });
  it('ad hoc in /private/var/folders/xx/T/ con internet -> livello 2', () => {
    const p = proc({ name: 'drop', path: '/private/var/folders/xx/yy/T/drop', sign: ADHOC });
    const r = mac([p], [conn(p.pid)]);
    expect(r.byPid.get(p.pid).level).toBe(2);
    expect(codes(r.byPid.get(p.pid))).toEqual(['unsigned_temp_internet']);
  });
  it('ad hoc brew in /opt/homebrew/bin con internet -> normale', () => {
    const p = proc({ name: 'wget', path: '/opt/homebrew/bin/wget', sign: ADHOC });
    expect(mac([p], [conn(p.pid)]).byPid.get(p.pid).level).toBe(0);
  });
  it('ad hoc in ascolto da cartella utente -> niente (non conta come non firmato)', () => {
    const p = proc({ name: 'srv', path: '/Users/x/bin/srv', sign: ADHOC });
    const r = mac([p], [conn(p.pid, { localAddr: '0.0.0.0', localPort: 8080, remoteAddr: null, remotePort: null, state: 'listen' })]);
    expect(r.byPid.get(p.pid).level).toBe(0);
  });
  it('ad hoc sotto AppTranslocation -> normale', () => {
    const p = proc({ name: 'App', path: '/private/var/folders/xx/yy/T/AppTranslocation/ABC/d/App.app/Contents/MacOS/App', sign: ADHOC });
    expect(mac([p], [conn(p.pid)]).byPid.get(p.pid).level).toBe(0);
  });
  it('ad hoc nella cartella dell app stessa -> normale', () => {
    const p = proc({ name: 'Xtreme Monitor', path: '/private/var/folders/xx/yy/T/xm/Xtreme Monitor', sign: ADHOC });
    expect(mac([p], [conn(p.pid)], {}, { selfPid: 1, selfDir: '/private/var/folders/xx/yy/T/xm' }).byPid.get(p.pid).level).toBe(0);
  });
});

describe('editori fidati e programmi di controllo remoto', () => {
  it('editori noti, senza distinzione di maiuscole', () => {
    for (const n of ['Microsoft Corporation', 'GOOGLE LLC', 'Apple', 'Valve Corp.', 'NVIDIA Corporation', 'Advanced Micro Devices, Inc.', 'Avast Software s.r.o.', 'Gen Digital Inc.', 'Bitdefender SRL', 'Mozilla Corporation']) {
      expect(isTrustedPublisher(n), n).toBe(true);
    }
  });
  it('l editore conta solo a inizio nome (Mario Google non e fidato)', () => {
    expect(isTrustedPublisher('Mario Google')).toBe(false);
    expect(isTrustedPublisher('Fake Microsoft Corporation')).toBe(false);
    expect(isTrustedPublisher('Google LLC')).toBe(true);
  });
  it('editori sconosciuti o solo simili nel nome non sono fidati', () => {
    for (const n of ['Intelligent Malware Ltd', 'Samsung Electronics', null, '', 'Amdocs']) {
      expect(isTrustedPublisher(n), String(n)).toBe(false);
    }
  });
  it('riconosce i programmi di controllo remoto dal nome', () => {
    for (const n of ['AnyDesk.exe', 'TeamViewer.exe', 'TeamViewer_Service.exe', 'rustdesk.exe', 'UltraViewer_Desktop.exe', 'ScreenConnect.ClientService.exe', 'remoting_host.exe', 'SRService.exe', 'winvnc.exe', 'tvnserver.exe']) {
      expect(isRemoteAccessTool(n), n).toBe(true);
    }
    for (const n of ['chrome.exe', 'svchost.exe', 'vncsomething-not.exe', 'Teams.exe']) expect(isRemoteAccessTool(n), n).toBe(false);
  });
});
