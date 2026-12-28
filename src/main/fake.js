// Dati finti per lo sviluppo, il test di fumo e le immagini del sito (XM_FAKE_DATA=1).
// Sostituiscono tutte le fonti vere del processo principale con dati deterministici e realistici:
// ~25 processi, ~60 connessioni verso ~8 paesi, un avviso sospetto (IP in lista) e uno da controllare
// (AnyDesk), sensori con la GPU. XM_FAKE_PLATFORM=win|mac sceglie la variante (Windows: manca la
// temperatura della CPU perché serve PawnIO). I valori si muovono piano nel tempo, così i grafici vivono.
// I livelli di rischio e gli avvisi escono dal motore vero (risk.js), con firme e posizioni finte.
// Gli IP «cattivi» sono indirizzi di documentazione (RFC 5737): nessun server reale viene accusato.
const { assess, connKey } = require('./risk');

const GB = 1024 ** 3;
const MB = 1024 ** 2;

// Rumore deterministico: stesso istante → stesso valore, nessun Math.random.
function wave(t, seed, period = 23) {
  const a = Math.sin((t / period + seed * 1.7) * Math.PI * 2);
  const b = Math.sin((t / (period * 0.37) + seed * 3.1) * Math.PI * 2);
  return (a * 0.65 + b * 0.35 + 1) / 2; // 0..1
}

// Paesi: posizione = centro del paese (come ipinfo con centroids.json).
const COUNTRIES = {
  US: ['Stati Uniti', 39.83, -98.58], IE: ['Irlanda', 53.18, -8.14], DE: ['Germania', 51.11, 10.39],
  NL: ['Paesi Bassi', 52.25, 5.54], IT: ['Italia', 42.79, 12.07], FR: ['Francia', 46.63, 2.45],
  GB: ['Regno Unito', 54.12, -2.87], SE: ['Svezia', 62.78, 16.75], RU: ['Russia', 61.98, 96.69],
  HK: ['Hong Kong', 22.4, 114.11],
};

const SIGNED = (publisher, trusted = true) => ({ status: 'signed', publisher, trusted });
const UNSIGNED = { status: 'unsigned', publisher: null, trusted: false };

// Remoti: [ip, porta, paese, asn, organizzazione, host, liste]
const R = {
  google1: ['142.250.180.14', 443, 'US', 15169, 'Google LLC', 'mil04s43-in-f14.1e100.net'],
  google2: ['142.250.184.99', 443, 'US', 15169, 'Google LLC', null],
  google3: ['172.217.21.67', 443, 'US', 15169, 'Google LLC', null],
  yt: ['142.250.201.110', 443, 'US', 15169, 'Google LLC', null],
  ms1: ['13.107.42.14', 443, 'US', 8068, 'Microsoft Corporation', null],
  ms2: ['20.42.65.92', 443, 'US', 8075, 'Microsoft Corporation', null],
  msIE: ['52.169.118.173', 443, 'IE', 8075, 'Microsoft Corporation', null],
  msIE2: ['40.127.240.158', 443, 'IE', 8075, 'Microsoft Corporation', null],
  teams: ['52.113.194.132', 443, 'NL', 8075, 'Microsoft Corporation', null],
  od: ['13.69.109.130', 443, 'NL', 8075, 'Microsoft Corporation', null],
  aws1: ['3.120.45.211', 443, 'DE', 16509, 'Amazon.com, Inc.', 'ec2-3-120-45-211.eu-central-1.compute.amazonaws.com'],
  aws2: ['18.159.67.14', 443, 'DE', 16509, 'Amazon.com, Inc.', null],
  hetz: ['78.46.12.90', 443, 'DE', 24940, 'Hetzner Online GmbH', null],
  cf: ['104.16.123.96', 443, 'US', 13335, 'Cloudflare, Inc.', null],
  fastly: ['151.101.1.140', 443, 'US', 54113, 'Fastly, Inc.', null],
  steam: ['155.133.248.36', 27017, 'NL', 32590, 'Valve Corporation', null],
  steam2: ['162.254.197.40', 443, 'NL', 32590, 'Valve Corporation', null],
  spot: ['35.186.224.25', 443, 'SE', 15169, 'Spotify AB', null],
  spot2: ['104.199.65.124', 4070, 'SE', 15169, 'Spotify AB', null],
  disc: ['162.159.135.234', 443, 'US', 13335, 'Discord Inc.', null],
  drop: ['162.125.69.19', 443, 'US', 19679, 'Dropbox, Inc.', null],
  tim: ['151.38.39.114', 443, 'IT', 1267, 'Wind Tre S.p.A.', null],
  aruba: ['89.46.110.42', 443, 'IT', 31034, 'Aruba S.p.A.', 'webmail.aruba.it'],
  ovh: ['51.91.236.193', 443, 'FR', 16276, 'OVH SAS', null],
  bbc: ['151.101.0.81', 443, 'GB', 54113, 'Fastly, Inc.', null],
  apple1: ['17.253.53.207', 443, 'US', 714, 'Apple Inc.', null],
  apple2: ['17.57.146.52', 5223, 'US', 714, 'Apple Inc.', null],
  icloud: ['17.248.185.4', 443, 'IE', 714, 'Apple Inc.', null],
  zoom: ['170.114.10.75', 443, 'US', 30103, 'Zoom Video Communications', null],
  // Indirizzi di documentazione (RFC 5737) per i casi da segnalare.
  bad: ['203.0.113.66', 443, 'RU', 64500, 'Example Hosting LLC', null, ['ipsum']],
  anydesk: ['198.51.100.23', 443, 'HK', 64501, 'Example Networks Ltd', null],
};

// Processi: [pid, ppid, nome, nome comprensibile, percorso, utente, cpu base, memoria MB, firma, remoti...]
function procTable(win) {
  const U = win ? 'Mario' : 'mario';
  if (win) {
    const PF = 'C:\\Program Files';
    const LA = `C:\\Users\\${U}\\AppData\\Local`;
    const S32 = 'C:\\Windows\\System32';
    return [
      [4, 0, 'System', 'System', null, 'SYSTEM', 0.4, 0.1, null, []],
      [140, 4, 'Registry', 'Registry', null, 'SYSTEM', 0, 42, null, []],
      [512, 4, 'smss.exe', 'Gestione sessioni', `${S32}\\smss.exe`, 'SYSTEM', 0, 1.2, SIGNED('Microsoft Windows'), []],
      [688, 676, 'csrss.exe', 'Runtime client/server', `${S32}\\csrss.exe`, 'SYSTEM', 0.1, 6, SIGNED('Microsoft Windows'), []],
      [780, 676, 'wininit.exe', 'Avvio di Windows', `${S32}\\wininit.exe`, 'SYSTEM', 0, 7, SIGNED('Microsoft Windows'), []],
      [920, 780, 'services.exe', 'Servizi', `${S32}\\services.exe`, 'SYSTEM', 0.1, 12, SIGNED('Microsoft Windows'), []],
      [944, 780, 'lsass.exe', 'Sicurezza locale', `${S32}\\lsass.exe`, 'SYSTEM', 0.1, 22, SIGNED('Microsoft Windows'), []],
      [1104, 920, 'svchost.exe', 'Servizi di Windows', `${S32}\\svchost.exe`, 'SYSTEM', 0.3, 38, SIGNED('Microsoft Windows'), ['ms1', 'msIE']],
      [1388, 920, 'svchost.exe', 'Servizi di Windows', `${S32}\\svchost.exe`, 'NETWORK SERVICE', 0.2, 24, SIGNED('Microsoft Windows'), ['ms2']],
      [2240, 920, 'svchost.exe', 'Servizi di Windows', `${S32}\\svchost.exe`, 'LOCAL SERVICE', 0.1, 18, SIGNED('Microsoft Windows'), ['ms1', 'od']],
      [1520, 780, 'dwm.exe', 'Gestione finestre desktop', `${S32}\\dwm.exe`, 'DWM-1', 1.6, 96, SIGNED('Microsoft Windows'), []],
      [4012, 3990, 'explorer.exe', 'Esplora risorse', 'C:\\Windows\\explorer.exe', U, 0.8, 142, SIGNED('Microsoft Windows'), ['msIE2']],
      [3120, 920, 'MsMpEng.exe', 'Antivirus Microsoft Defender', 'C:\\ProgramData\\Microsoft\\Windows Defender\\Platform\\4.18.24090.11-0\\MsMpEng.exe', 'SYSTEM', 1.1, 210, SIGNED('Microsoft Corporation'), ['ms1', 'msIE']],
      [5480, 4012, 'chrome.exe', 'Google Chrome', `${PF}\\Google\\Chrome\\Application\\chrome.exe`, U, 4.2, 412, SIGNED('Google LLC'), ['google1', 'google2', 'google3', 'yt', 'cf', 'fastly', 'aws1', 'hetz', 'tim', 'bbc', 'ovh', 'google1', 'google3', 'cf', 'fastly', 'aws1', 'tim', 'msIE']],
      [5544, 5480, 'chrome.exe', 'Google Chrome', `${PF}\\Google\\Chrome\\Application\\chrome.exe`, U, 2.1, 268, SIGNED('Google LLC'), ['google1', 'yt', 'aws2', 'cf', 'google3', 'yt', 'fastly']],
      [5612, 5480, 'chrome.exe', 'Google Chrome', `${PF}\\Google\\Chrome\\Application\\chrome.exe`, U, 0.6, 122, SIGNED('Google LLC'), ['google2']],
      [6020, 4012, 'OneDrive.exe', 'Microsoft OneDrive', `${LA}\\Microsoft\\OneDrive\\OneDrive.exe`, U, 0.2, 88, SIGNED('Microsoft Corporation'), ['od', 'ms2']],
      [6188, 4012, 'ms-teams.exe', 'Microsoft Teams', `${PF}\\WindowsApps\\MSTeams_24295.605.3225.8804_x64__8wekyb3d8bbwe\\ms-teams.exe`, U, 1.4, 356, SIGNED('Microsoft Corporation'), ['teams', 'teams', 'msIE', 'ms1', 'ms2']],
      [6420, 4012, 'OUTLOOK.EXE', 'Microsoft Outlook', `${PF}\\Microsoft Office\\root\\Office16\\OUTLOOK.EXE`, U, 0.5, 198, SIGNED('Microsoft Corporation'), ['ms1', 'msIE2', 'aruba', 'ms2']],
      [6890, 4012, 'steam.exe', 'Steam', 'C:\\Program Files (x86)\\Steam\\steam.exe', U, 0.3, 144, SIGNED('Valve Corp.'), ['steam', 'steam2']],
      [7044, 4012, 'Spotify.exe', 'Spotify', `C:\\Users\\${U}\\AppData\\Roaming\\Spotify\\Spotify.exe`, U, 0.9, 176, SIGNED('Spotify AB'), ['spot', 'spot2', 'google3']],
      [7310, 4012, 'Discord.exe', 'Discord', `${LA}\\Discord\\app-1.0.9172\\Discord.exe`, U, 0.4, 164, SIGNED('Discord Inc.'), ['disc', 'disc', 'cf']],
      [7522, 4012, 'Dropbox.exe', 'Dropbox', `${PF}\\Dropbox\\Client\\Dropbox.exe`, U, 0.2, 120, SIGNED('Dropbox, Inc'), ['drop']],
      [8104, 4012, 'AnyDesk.exe', 'AnyDesk', 'C:\\Program Files (x86)\\AnyDesk\\AnyDesk.exe', U, 0.3, 34, SIGNED('philandro Software GmbH', false), ['anydesk']],
      [8640, 4012, 'updater.exe', 'updater.exe', `${LA}\\Temp\\updater.exe`, U, 0.7, 18, UNSIGNED, ['bad']],
      [9012, 4012, 'Xtreme Monitor.exe', 'Xtreme Monitor', `C:\\Users\\${U}\\Desktop\\XtremeMonitor\\Xtreme Monitor.exe`, U, 1.2, 140, UNSIGNED, []],
    ];
  }
  const APP = '/Applications';
  return [
    [0, 0, 'kernel_task', 'kernel_task', null, 'root', 2.1, 9, null, []],
    [1, 0, 'launchd', 'launchd', '/sbin/launchd', 'root', 0.2, 24, SIGNED('Software Signing'), []],
    [148, 1, 'WindowServer', 'WindowServer', '/System/Library/PrivateFrameworks/SkyLight.framework/Versions/A/Resources/WindowServer', '_windowserver', 3.8, 410, SIGNED('Software Signing'), []],
    [162, 1, 'loginwindow', 'loginwindow', '/System/Library/CoreServices/loginwindow.app/Contents/MacOS/loginwindow', U, 0.1, 58, SIGNED('Software Signing'), []],
    [410, 1, 'Finder', 'Finder', '/System/Library/CoreServices/Finder.app/Contents/MacOS/Finder', U, 0.3, 160, SIGNED('Software Signing'), ['icloud']],
    [418, 1, 'Dock', 'Dock', '/System/Library/CoreServices/Dock.app/Contents/MacOS/Dock', U, 0.2, 96, SIGNED('Software Signing'), []],
    [530, 1, 'mds_stores', 'mds_stores', '/System/Library/Frameworks/CoreServices.framework/Versions/A/Frameworks/Metadata.framework/Versions/A/Support/mds_stores', 'root', 0.8, 74, SIGNED('Software Signing'), []],
    [544, 1, 'cloudd', 'cloudd', '/System/Library/PrivateFrameworks/CloudKitDaemon.framework/Support/cloudd', U, 0.1, 42, SIGNED('Software Signing'), ['apple1', 'icloud']],
    [560, 1, 'apsd', 'apsd', '/System/Library/PrivateFrameworks/ApplePushService.framework/apsd', 'root', 0, 18, SIGNED('Software Signing'), ['apple2']],
    [588, 1, 'nsurlsessiond', 'nsurlsessiond', '/usr/libexec/nsurlsessiond', U, 0.1, 22, SIGNED('Software Signing'), ['apple1', 'msIE']],
    [1210, 1, 'Safari', 'Safari', `${APP}/Safari.app/Contents/MacOS/Safari`, U, 1.8, 320, SIGNED('Software Signing'), ['apple1', 'cf', 'bbc', 'fastly']],
    [1290, 1, 'com.apple.WebKit.WebContent', 'Safari (pagina web)', '/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent', U, 2.6, 290, SIGNED('Software Signing'), ['google2', 'tim', 'aruba']],
    [1402, 1, 'Google Chrome', 'Google Chrome', `${APP}/Google Chrome.app/Contents/MacOS/Google Chrome`, U, 3.9, 460, SIGNED('Developer ID Application: Google LLC (EQHXZ8M8AV)'), ['google1', 'google2', 'google3', 'yt', 'aws1', 'hetz', 'ovh', 'cf', 'google1', 'yt', 'fastly', 'tim', 'bbc']],
    [1440, 1402, 'Google Chrome Helper (Renderer)', 'Google Chrome (pagina web)', `${APP}/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Versions/131.0.6778.86/Helpers/Google Chrome Helper (Renderer).app/Contents/MacOS/Google Chrome Helper (Renderer)`, U, 2.2, 240, SIGNED('Developer ID Application: Google LLC (EQHXZ8M8AV)'), ['yt', 'aws2', 'google3', 'cf']],
    [1500, 1, 'Mail', 'Mail', `${APP}/Mail.app/Contents/MacOS/Mail`, U, 0.4, 180, SIGNED('Software Signing'), ['aruba', 'icloud', 'ms1']],
    [1560, 1, 'Spotify', 'Spotify', `${APP}/Spotify.app/Contents/MacOS/Spotify`, U, 1.0, 210, SIGNED('Developer ID Application: Spotify (2FNC3A47ZF)'), ['spot', 'spot2', 'google3']],
    [1610, 1, 'Slack', 'Slack', `${APP}/Slack.app/Contents/MacOS/Slack`, U, 0.7, 260, SIGNED('Developer ID Application: Slack Technologies, Inc. (BQR82RBBHL)'), ['aws1', 'aws2', 'cf', 'aws1', 'fastly']],
    [1688, 1, 'Microsoft Teams', 'Microsoft Teams', `${APP}/Microsoft Teams.app/Contents/MacOS/MSTeams`, U, 1.3, 330, SIGNED('Developer ID Application: Microsoft Corporation (UBF8T346G9)'), ['teams', 'teams', 'msIE2', 'ms1', 'ms2']],
    [1720, 1, 'Dropbox', 'Dropbox', `${APP}/Dropbox.app/Contents/MacOS/Dropbox`, U, 0.2, 140, SIGNED('Developer ID Application: Dropbox, Inc. (G7HH3F8CAK)'), ['drop', 'drop']],
    [1790, 1, 'zoom.us', 'Zoom', `${APP}/zoom.us.app/Contents/MacOS/zoom.us`, U, 0.6, 190, SIGNED('Developer ID Application: Zoom Video Communications, Inc. (BJ4HAAB9B3)'), ['zoom', 'od']],
    [1830, 1, 'Code Helper', 'Visual Studio Code', `${APP}/Visual Studio Code.app/Contents/Frameworks/Code Helper.app/Contents/MacOS/Code Helper`, U, 0.9, 220, SIGNED('Developer ID Application: Microsoft Corporation (UBF8T346G9)'), ['ms2', 'disc']],
    [1902, 1, 'Music', 'Musica', `${APP}/Music.app/Contents/MacOS/Music`, U, 0.1, 88, SIGNED('Software Signing'), ['apple1']],
    [2050, 1, 'AnyDesk', 'AnyDesk', `${APP}/AnyDesk.app/Contents/MacOS/AnyDesk`, U, 0.3, 46, SIGNED('Developer ID Application: philandro Software GmbH (JCJT58G84C)', false), ['anydesk']],
    [2210, 1, 'updater', 'updater', `/private/var/folders/7x/q2k1m9_d5lz0wvn8k3f4h0r40000gn/T/updater`, U, 0.7, 16, UNSIGNED, ['bad']],
    [2300, 1, 'Xtreme Monitor', 'Xtreme Monitor', `${APP}/Xtreme Monitor.app/Contents/MacOS/Xtreme Monitor`, U, 1.1, 150, SIGNED('-', false), []],
  ];
}

function ipInfoOf(key) {
  const r = R[key];
  const c = COUNTRIES[r[2]];
  return {
    scope: 'public', countryCode: r[2], countryName: c[0], lat: c[1], lon: c[2],
    asn: r[3], org: r[4], host: r[5] || null, listed: r[6] ? [...r[6]] : [],
  };
}

function localInfo(scope) {
  return { scope, countryCode: null, countryName: null, lat: null, lon: null, asn: null, org: null, host: null, listed: [] };
}

function createFake({ platform = 'mac', now = Date.now } = {}) {
  const win = platform === 'win';
  const nodePlatform = win ? 'win32' : 'darwin';
  const t0 = now();
  const startEpoch = t0 - 3 * 3600 * 1000;
  const table = procTable(win);
  const env = win
    ? { USERPROFILE: 'C:\\Users\\Mario', TEMP: 'C:\\Users\\Mario\\AppData\\Local\\Temp', TMP: 'C:\\Users\\Mario\\AppData\\Local\\Temp', LOCALAPPDATA: 'C:\\Users\\Mario\\AppData\\Local', SystemRoot: 'C:\\Windows' }
    : { HOME: '/Users/mario' };
  const selfPid = table[table.length - 1][0];
  const killed = new Set();
  let elevated = false;
  const sec = () => (now() - t0) / 1000;

  function rawProcs() {
    const s = sec();
    return table.filter((r) => !killed.has(r[0])).map(([pid, ppid, name, displayName, path, user, cpu, memMB, sign], i) => ({
      pid, ppid, name, displayName, path, user,
      cpu: Math.round(cpu * (0.6 + wave(s, i, 11) * 0.8) * 10) / 10,
      memBytes: Math.round(memMB * MB * (0.97 + wave(s, i + 40, 40) * 0.06)),
      diskSec: win ? Math.round(wave(s, i + 7, 9) * 40000 * (cpu > 1 ? 4 : 1)) : null,
      startTime: startEpoch + i * 61000,
      company: win && path ? (sign && sign.publisher ? sign.publisher : null) : null,
      conns: 0,
      sign,
      protected: pid === selfPid || pid < 1000,
    }));
  }

  function rawConns() {
    const s = sec();
    const out = [];
    let port = 50100;
    table.forEach(([pid, , , , , , , , , remotes], i) => {
      if (killed.has(pid)) return;
      remotes.forEach((key, j) => {
        // Qualche connessione va e viene, come nella realtà (mai quelle da segnalare).
        if (j > 2 && key !== 'bad' && key !== 'anydesk' && wave(s, i * 7 + j, 17) < 0.18) return;
        const r = R[key];
        out.push({ proto: 'tcp', family: 4, localAddr: '192.168.1.34', localPort: port + j, remoteAddr: r[0], remotePort: r[1], state: 'established', pid });
      });
      port += 10;
    });
    // Rete locale, loopback e porte in ascolto: escluse dalla mappa.
    const pidOf = (n) => (table.find((r) => r[2] === n) || [null])[0];
    const browser = pidOf(win ? 'chrome.exe' : 'Google Chrome');
    out.push(
      { proto: 'tcp', family: 4, localAddr: '192.168.1.34', localPort: 51820, remoteAddr: '192.168.1.1', remotePort: 80, state: 'established', pid: browser },
      { proto: 'udp', family: 4, localAddr: '0.0.0.0', localPort: 5353, remoteAddr: null, remotePort: null, state: 'listen', pid: win ? 1388 : 560 },
      { proto: 'tcp', family: 4, localAddr: '127.0.0.1', localPort: 52011, remoteAddr: '127.0.0.1', remotePort: 52012, state: 'established', pid: browser },
      { proto: 'tcp', family: 6, localAddr: '::', localPort: win ? 445 : 7000, remoteAddr: null, remotePort: null, state: 'listen', pid: win ? 4 : 418 },
      { proto: 'tcp', family: 4, localAddr: '192.168.1.34', localPort: 51900, remoteAddr: '192.168.1.20', remotePort: 445, state: 'time_wait', pid: win ? 4 : 410 },
    );
    return out.filter((c) => c.pid !== null && !killed.has(c.pid));
  }

  const lookup = (addr) => {
    if (!addr) return null;
    if (addr.startsWith('127.') || addr === '::1') return localInfo('loopback');
    if (addr.startsWith('192.168.')) return localInfo('local');
    const key = Object.keys(R).find((k) => R[k][0] === addr);
    return key ? ipInfoOf(key) : localInfo('local');
  };

  // Un solo giro: processi, connessioni, rischio, avvisi (coerenti tra loro).
  function snapshot() {
    const procs = rawProcs();
    const conns = rawConns();
    const counts = new Map();
    for (const c of conns) if (c.remoteAddr) counts.set(c.pid, (counts.get(c.pid) || 0) + 1);
    for (const p of procs) p.conns = counts.get(p.pid) || 0;
    const res = assess({ procs, conns, ipinfo: { lookup }, platform: nodePlatform, env, selfPid });
    return {
      procs: procs.map((p) => ({ ...p, risk: res.byPid.get(p.pid) || { level: 0, reasons: [] } })),
      conns: conns.map((c) => ({ ...c, ip: c.remoteAddr ? lookup(c.remoteAddr) : null, risk: res.byConn.get(connKey(c)) || { level: 0, reasons: [] } })),
      alerts: res.alerts,
    };
  }

  function perfSample() {
    const s = sec();
    const load = 12 + wave(s, 1, 14) * 20 + wave(s, 9, 4.3) * 9;
    const cores = win ? 16 : 12;
    return {
      t: now(),
      cpu: {
        load: Math.round(load * 10) / 10,
        perCore: Array.from({ length: cores }, (_, i) => Math.round(Math.min(100, load * (0.4 + wave(s, i + 3, 7) * 1.3)) * 10) / 10),
        speedGHz: win ? 4.2 + wave(s, 2, 9) * 0.9 : 3.5 + wave(s, 2, 9) * 0.9,
        model: win ? 'AMD Ryzen 7 7800X3D' : 'Apple M4 Pro',
      },
      mem: {
        total: (win ? 32 : 24) * GB,
        used: (win ? 13.4 : 14.6) * GB + wave(s, 4, 60) * 0.6 * GB,
        available: (win ? 18.2 : 9.1) * GB,
        swapTotal: (win ? 4 : 3) * GB,
        swapUsed: 0.4 * GB,
      },
      net: (() => {
        const rx = 1.6 * MB + wave(s, 5, 8) * 1.6 * MB;
        const tx = 180 * 1024 + wave(s, 6, 6) * 260 * 1024;
        return { rxSec: Math.round(rx), txSec: Math.round(tx), ifaces: [{ name: win ? 'Ethernet' : 'en0', rxSec: Math.round(rx), txSec: Math.round(tx) }] };
      })(),
      disks: win
        ? [{ mount: 'C:', label: 'NTFS', size: 1000 * GB, used: 612 * GB, readSec: Math.round(wave(s, 7, 5) * 9 * MB), writeSec: Math.round(wave(s, 8, 5) * 4 * MB) },
          { mount: 'D:', label: 'NTFS', size: 2000 * GB, used: 1210 * GB, readSec: 0, writeSec: Math.round(wave(s, 10, 7) * 0.5 * MB) }]
        : [{ mount: '/', label: 'APFS', size: 994 * GB, used: 571 * GB, readSec: Math.round(wave(s, 7, 5) * 12 * MB), writeSec: Math.round(wave(s, 8, 5) * 5 * MB) }],
      diskIO: { readSec: Math.round(wave(s, 7, 5) * 9 * MB), writeSec: Math.round(wave(s, 8, 5) * 4 * MB) },
      battery: win ? null : { percent: 86, charging: true, healthPct: 97, cycles: 112 },
      uptime: Math.round(3 * 3600 + s),
    };
  }

  function perfStatic() {
    return win
      ? { manufacturer: 'Micro-Star International Co., Ltd.', model: 'MS-7E26', os: 'Microsoft Windows 11 Pro', osVersion: '10.0.26100', cpu: 'AMD Ryzen 7 7800X3D', cores: 16, board: 'MAG B650 TOMAHAWK WIFI', gpusStatic: [{ name: 'NVIDIA GeForce RTX 4070', vendor: 'NVIDIA', vramMB: 12282 }] }
      : { manufacturer: 'Apple Inc.', model: 'Mac16,11', os: 'macOS', osVersion: '27.2.1', cpu: 'Apple M4 Pro', cores: 12, board: null, gpusStatic: [{ name: 'Apple M4 Pro', vendor: 'Apple', vramMB: null }] };
  }

  function sensors() {
    const s = sec();
    if (win) {
      return {
        source: 'lhm',
        cpu: { tempC: null, powerW: null, clocksMHz: Array.from({ length: 8 }, (_, i) => Math.round(4200 + wave(s, i, 5) * 800)) },
        gpus: [{ name: 'NVIDIA GeForce RTX 4070', vendor: 'NVIDIA', loadPct: Math.round(8 + wave(s, 11, 10) * 22), tempC: Math.round(44 + wave(s, 12, 30) * 8),
          memUsed: 3.1 * GB, memTotal: 12 * GB, clockMHz: Math.round(1900 + wave(s, 13, 8) * 500), fanRpm: Math.round(1100 + wave(s, 14, 20) * 300), powerW: Math.round(38 + wave(s, 15, 9) * 40) }],
        temps: [{ group: 'motherboard', label: 'Scheda madre', c: 38 }, { group: 'storage', label: 'Samsung SSD 990 PRO 1TB', c: 41 }],
        fans: [{ label: 'CPU', rpm: Math.round(980 + wave(s, 16, 15) * 200) }, { label: 'Sistema 1', rpm: 820 }],
        disksHealth: [{ name: 'Samsung SSD 990 PRO 1TB', tempC: 41, healthPct: 98 }, { name: 'WDC WD20EZBX', tempC: 34, healthPct: null }],
        missing: [{ what: 'cpu.temp', why: 'needs_pawnio' }, { what: 'cpu.power', why: 'needs_pawnio' }],
      };
    }
    return {
      source: 'mac',
      cpu: { tempC: Math.round((52 + wave(s, 17, 25) * 10) * 10) / 10, powerW: Math.round((6 + wave(s, 18, 6) * 9) * 10) / 10, clocksMHz: [] },
      gpus: [{ name: 'Apple M4 Pro', vendor: 'Apple', loadPct: Math.round(4 + wave(s, 11, 10) * 14), tempC: Math.round(46 + wave(s, 12, 30) * 6), memUsed: null, memTotal: null, clockMHz: null, fanRpm: null, powerW: Math.round((1 + wave(s, 15, 9) * 4) * 10) / 10 }],
      temps: [{ group: 'cpu', label: 'CPU (media)', c: 55 }, { group: 'battery', label: 'Batteria', c: 31 }],
      fans: [{ label: 'Ventola', rpm: Math.round(1200 + wave(s, 16, 15) * 300) }],
      disksHealth: [{ name: 'APPLE SSD AP1024Z', tempC: null, healthPct: null }],
      missing: [{ what: 'cpu.clocks', why: 'not_exposed' }, { what: 'disks.health', why: 'not_exposed' }],
    };
  }

  // Al posto di elevate.js: «Sblocca tutto» riesce subito (sul Mac resta attivo, su Windows si «riavvia»).
  const elevator = {
    elevate: async () => { elevated = true; return { ok: true }; },
    status: () => ({ platform: nodePlatform, active: elevated, loopPid: null, elevated }),
    pawnio: async () => ({ installed: false, page: 'https://pawnio.eu' }),
    isElevated: async () => elevated,
    privilegedLsof: () => null,
    consumeResume: () => null,
    stop: () => {},
  };

  // Al posto di kill.js: protetti e app stessa rifiutati, gli altri si «chiudono» davvero dall'elenco.
  async function kill(target) {
    const pid = target && Number.isInteger(target.pid) ? target.pid : null;
    const p = table.find((r) => r[0] === pid);
    if (!p || killed.has(pid)) return { ok: false, reason: 'gone' };
    if (pid === selfPid || pid < 1000) return { ok: false, reason: 'protected' };
    killed.add(pid);
    return { ok: true };
  }

  return { platform: nodePlatform, snapshot, perfSample, perfStatic, sensors, elevator, kill, icon: async () => null };
}

module.exports = { createFake };
