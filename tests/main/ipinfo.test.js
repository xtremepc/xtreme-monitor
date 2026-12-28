import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { classifyScope, createIpInfo } = require('../../src/main/ipinfo.js');

// Archivi finti: stessa forma di mmdb-lib (get(ip) -> record | null) e stessi campi di DB-IP Lite.
const countryDb = {
  get: (ip) => {
    if (ip === '8.8.8.8') return { country: { iso_code: 'US', names: { en: 'United States' } } };
    if (ip === '5.5.5.5') return { country: { iso_code: 'ZZ', names: { en: 'Zedland' } } };
    return null;
  },
};
const asnDb = {
  get: (ip) => (ip === '8.8.8.8' ? { autonomous_system_number: 15169, autonomous_system_organization: 'Google LLC' } : null),
};
const centroids = { US: [39.89, -98.82, 'Stati Uniti', 'United States'] };
const mk = (extra = {}) => createIpInfo({ countryDb, asnDb, centroids, reverse: async () => ['dns.google'], ...extra });

describe('classifyScope', () => {
  it('scope di indirizzi privati, CGNAT, IPv6 locali e mappati', () => {
    for (const ip of ['10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.1.1', '100.64.0.1', '100.127.1.1', '169.254.1.1', '224.0.0.1', '239.1.1.1', 'fc00::1', 'fd12::1', 'fe80::1', 'ff02::1', '::ffff:192.168.1.5']) {
      expect(classifyScope(ip), ip).toBe('local');
    }
    for (const ip of ['127.0.0.1', '127.9.9.9', '::1', '::ffff:127.0.0.1']) expect(classifyScope(ip), ip).toBe('loopback');
    for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '2001:4860:4860::8888', '::ffff:8.8.8.8']) {
      expect(classifyScope(ip), ip).toBe('public');
    }
  });
  it('indirizzi con zona e non validi', () => {
    expect(classifyScope('fe80::1%en0')).toBe('local');
    expect(classifyScope('')).toBe('local');
    expect(classifyScope(null)).toBe('local');
  });
});

describe('createIpInfo', () => {
  it('lookup su archivio finto', () => {
    expect(mk().lookup('8.8.8.8')).toEqual({
      scope: 'public', countryCode: 'US', countryName: 'United States', lat: 39.89, lon: -98.82,
      asn: 15169, org: 'Google LLC', host: null, listed: [],
    });
  });
  it('IP locale → nessun paese e nessuna coordinata', () => {
    const get = vi.fn(() => null);
    const info = createIpInfo({ countryDb: { get }, asnDb: { get }, centroids, reverse: async () => null }).lookup('192.168.1.10');
    expect(info).toMatchObject({ scope: 'local', countryCode: null, countryName: null, lat: null, lon: null, asn: null, org: null });
    expect(get).not.toHaveBeenCalled();
  });
  it('paese senza centroide → lat/lon null', () => {
    expect(mk().lookup('5.5.5.5')).toMatchObject({ countryCode: 'ZZ', countryName: 'Zedland', lat: null, lon: null });
  });
  it('IP sconosciuto → tutto null, scope public', () => {
    expect(mk().lookup('9.9.9.9')).toMatchObject({ scope: 'public', countryCode: null, lat: null, asn: null, org: null });
  });
  it('archivio che solleva errore → valori null', () => {
    const bad = { get: () => { throw new Error('x'); } };
    expect(createIpInfo({ countryDb: bad, asnDb: bad, centroids, reverse: async () => null }).lookup('8.8.8.8')).toMatchObject({ countryCode: null, asn: null });
  });
  it('cache LRU da 5000 voci', () => {
    const get = vi.fn(() => null);
    const info = createIpInfo({ countryDb: { get }, asnDb: { get: () => null }, centroids, reverse: async () => null });
    const a = info.lookup('8.8.4.4');
    expect(info.lookup('8.8.4.4')).toBe(a);
    expect(get).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 5000; i++) info.lookup(`1.${i >> 8}.${i & 255}.1`);
    get.mockClear();
    info.lookup('8.8.4.4'); // espulso: va ricalcolato
    expect(get).toHaveBeenCalledTimes(1);
  });
  it('host() risolve, mette in cache e aggiorna lookup', async () => {
    const reverse = vi.fn(async () => ['dns.google']);
    const info = mk({ reverse });
    expect(await info.host('8.8.8.8')).toBe('dns.google');
    expect(await info.host('8.8.8.8')).toBe('dns.google');
    expect(reverse).toHaveBeenCalledTimes(1);
    expect(info.lookup('8.8.8.8').host).toBe('dns.google');
  });
  it('host() con errore o IP locale → null', async () => {
    expect(await mk({ reverse: async () => { throw new Error('ENOTFOUND'); } }).host('8.8.8.8')).toBeNull();
    const reverse = vi.fn();
    expect(await mk({ reverse }).host('10.0.0.1')).toBeNull();
    expect(reverse).not.toHaveBeenCalled();
  });
  it('host() con timeout 1500 ms → null, mai blocca', async () => {
    vi.useFakeTimers();
    try {
      const info = mk({ reverse: () => new Promise(() => {}) });
      const p = info.host('8.8.8.8');
      await vi.advanceTimersByTimeAsync(1499);
      let done = false;
      p.then(() => { done = true; });
      await Promise.resolve();
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(2);
      expect(await p).toBeNull();
    } finally { vi.useRealTimers(); }
  });
  it('host(): risultato valido in cache 1 ora, null o timeout 10 minuti (poi si richiede)', async () => {
    let t = 0;
    let answer = null;
    const reverse = vi.fn(async () => (answer ? [answer] : []));
    const info = createIpInfo({ countryDb: { get: () => null }, asnDb: { get: () => null }, centroids, reverse, now: () => t });
    expect(info.needsHost('8.8.8.8')).toBe(true);
    expect(info.needsHost('10.0.0.1')).toBe(false);
    expect(await info.host('8.8.8.8')).toBeNull();
    expect(info.needsHost('8.8.8.8')).toBe(false);
    t = 9 * 60_000;
    await info.host('8.8.8.8');
    expect(reverse).toHaveBeenCalledTimes(1);
    t = 10 * 60_000 + 1;
    answer = 'dns.google';
    expect(info.needsHost('8.8.8.8')).toBe(true);
    expect(await info.host('8.8.8.8')).toBe('dns.google');
    expect(reverse).toHaveBeenCalledTimes(2);
    t += 59 * 60_000;
    expect(info.needsHost('8.8.8.8')).toBe(false);
    t += 2 * 60_000;
    expect(info.needsHost('8.8.8.8')).toBe(true);
    expect(info.lookup('8.8.8.8').host).toBe('dns.google'); // scaduto ma ancora mostrato finché non si rinnova
  });
  it('needsHost falso mentre la richiesta è in corso', async () => {
    let done;
    const info = mk({ reverse: () => new Promise((r) => { done = r; }) });
    const p = info.host('8.8.8.8');
    expect(info.needsHost('8.8.8.8')).toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    done(['x.example']);
    expect(await p).toBe('x.example');
  });
});
