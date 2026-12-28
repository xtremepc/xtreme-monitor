import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createEnricher } = require('../../src/main/enrich.js');

const frozenInfo = Object.freeze({ scope: 'public', countryCode: 'US', countryName: 'United States', lat: null, lon: null, asn: null, org: null, host: null, listed: Object.freeze([]) });
const ipinfo = { lookup: (ip) => (ip.startsWith('192.168.') ? { ...frozenInfo, scope: 'local' } : frozenInfo) };
const proc = { pid: 5, name: 'a.exe', path: 'C:\\Users\\x\\AppData\\Local\\Temp\\a.exe', conns: 2, sign: null };
const conns = [
  { proto: 'tcp', family: 4, localAddr: '192.168.1.2', localPort: 5000, remoteAddr: '203.0.113.9', remotePort: 443, state: 'established', pid: 5 },
  { proto: 'tcp', family: 4, localAddr: '192.168.1.2', localPort: 5001, remoteAddr: '192.168.1.9', remotePort: 80, state: 'established', pid: 5 },
  { proto: 'udp', family: 4, localAddr: '0.0.0.0', localPort: 5353, remoteAddr: null, remotePort: null, state: 'other', pid: 5 },
];

describe('createEnricher', () => {
  it('copia ip (cache non toccata), aggiunge liste solo ai pubblici e risk; firma null finche non controllata', async () => {
    const matched = [];
    const lists = { match: (ip) => { matched.push(ip); return ['spamhaus-drop']; } };
    let resolveSig;
    const signature = { peek: () => null, check: () => new Promise((r) => { resolveSig = r; }) };
    const e = createEnricher({ ipinfo, lists, signature, platform: 'win32', env: { SystemRoot: 'C:\\Windows', TEMP: 'C:\\Users\\x\\AppData\\Local\\Temp', USERPROFILE: 'C:\\Users\\x' } });
    const procs = e.onProcs([proc]);
    expect(procs[0].sign).toBeNull();
    expect(procs[0].risk.level).toBe(0);
    const out = e.onConns(conns);
    expect(out[0].ip.listed).toEqual(['spamhaus-drop']);
    expect(out[0].ip).not.toBe(frozenInfo);
    expect(out[0].risk.level).toBe(2);
    expect(out[1].ip.scope).toBe('local');
    expect(out[1].risk.level).toBe(0);
    expect(out[2].ip).toBeNull();
    expect(matched).toEqual(['203.0.113.9']);
    expect(e.alerts()[0]).toMatchObject({ pid: 5, level: 2 });
    expect(typeof resolveSig).toBe('function'); // controllo partito in sottofondo
    expect(e.onProcs([proc])[0].risk.level).toBe(2); // il giro dei processi vede le connessioni
  });

  it('chiede la firma una sola volta per percorso', () => {
    let n = 0;
    const signature = { peek: () => ({ status: 'unsigned', publisher: null, trusted: false }), check: async () => { n++; } };
    const e = createEnricher({ ipinfo, lists: { match: () => [] }, signature, platform: 'darwin', env: { HOME: '/Users/x' } });
    e.onProcs([proc]); e.onProcs([proc]); e.onProcs([proc]);
    expect(n).toBe(1);
  });

  it('selfPid e selfPaths arrivano ad assess: il processo dell app non e segnalato', () => {
    const me = { pid: 77, ppid: 1, name: 'Xtreme Monitor.exe', path: 'C:\\Users\\x\\AppData\\Local\\Temp\\xm\\Xtreme Monitor.exe', conns: 1, sign: null };
    const signature = { peek: () => ({ status: 'unsigned', publisher: null, trusted: false }), check: async () => {} };
    const e = createEnricher({ ipinfo, lists: { match: () => [] }, signature, platform: 'win32', env: { SystemRoot: 'C:\\Windows', TEMP: 'C:\\Users\\x\\AppData\\Local\\Temp', USERPROFILE: 'C:\\Users\\x' }, selfPid: 77, selfPaths: { files: [], dirs: ['C:\\Users\\x\\AppData\\Local\\Temp\\xm'] } });
    e.onProcs([me]);
    e.onConns([{ ...conns[0], pid: 77 }]);
    expect(e.alerts()).toEqual([]);
  });

  it('host: DNS inverso in sottofondo per gli IP pubblici, al massimo 4 alla volta, mostrato nei giri successivi', async () => {
    const hosts = new Map();
    const waiting = [];
    let active = 0;
    let peak = 0;
    const base = (ip) => ({ ...frozenInfo, scope: ip.startsWith('192.168.') ? 'local' : 'public', host: hosts.get(ip) ?? null });
    const ip2 = {
      lookup: base,
      needsHost: (ip) => !ip.startsWith('192.168.') && !hosts.has(ip) && !waiting.some((w) => w.ip === ip),
      host: (ip) => new Promise((res) => {
        active++; peak = Math.max(peak, active);
        waiting.push({ ip, done: (name) => { hosts.set(ip, name); active--; res(name); } });
      }),
    };
    const signature = { peek: () => null, check: async () => {} };
    const e = createEnricher({ ipinfo: ip2, lists: { match: () => [] }, signature, platform: 'darwin', env: { HOME: '/Users/x' } });
    const many = Array.from({ length: 10 }, (_, i) => ({ ...conns[0], localPort: 6000 + i, remoteAddr: `203.0.113.${i + 1}` }));
    const out = e.onConns([...many, conns[1]]); // non aspetta il DNS
    expect(out[0].ip.host).toBeNull();
    expect(waiting.length).toBe(4);
    e.onConns([...many, conns[1]]); // un secondo giro non duplica le richieste
    expect(waiting.length).toBe(4);
    while (waiting.length) {
      const w = waiting.shift();
      w.done(`h${w.ip.split('.').pop()}.example`);
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(peak).toBe(4);
    expect(hosts.size).toBe(10);
    const again = e.onConns([...many, conns[1]]);
    expect(again[0].ip.host).toBe('h1.example');
    expect(again[10].ip.host).toBeNull(); // locale: mai chiesto
    expect(hosts.has('192.168.1.9')).toBe(false);
  });
});
