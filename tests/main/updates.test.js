import { describe, it, expect, vi } from 'vitest';
import { isNewer, checkUpdate, VERSION_URL, DEFAULT_PAGE } from '../../src/main/updates.js';

// Test della radio adattati: stesso confronto, stesso giorno di attesa, indirizzi del Monitor.
const DAY = 86400000;
const PAGE = 'https://xtremepc.it/download#xtreme-monitor';
const reply = (body, ok = true) => vi.fn(async () => ({ ok, json: async () => body }));
const run = (fetch, over = {}) => checkUpdate({
  fetch, currentVersion: '0.1.0', lastCheck: 0, now: 10 * DAY, ...over,
});

describe('indirizzi', () => {
  it('version.json e pagina del prodotto senza www', () => {
    expect(VERSION_URL).toBe('https://xtremepc.it/monitor/version.json');
    expect(DEFAULT_PAGE).toBe(PAGE);
  });
  it('la richiesta va a VERSION_URL', async () => {
    const fetch = reply({ version: '0.1.0' });
    await run(fetch);
    expect(fetch.mock.calls[0][0]).toBe(VERSION_URL);
  });
});

describe('isNewer', () => {
  it('confronta numero per numero', () => {
    expect(isNewer('0.2.0', '0.1.9')).toBe(true);
    expect(isNewer('0.10.0', '0.9.0')).toBe(true);
    expect(isNewer('1.0.0', '0.99.99')).toBe(true);
  });
  it('uguale o più vecchia → falso', () => {
    expect(isNewer('0.1.0', '0.1.0')).toBe(false);
    expect(isNewer('0.1.0', '0.1.1')).toBe(false);
  });
  it('versioni malformate → falso', () => {
    expect(isNewer('abc', '0.1.0')).toBe(false);
    expect(isNewer('1.2', '0.1.0')).toBe(false);
    expect(isNewer(undefined, '0.1.0')).toBe(false);
  });
});

describe('updates: version.json più nuovo → avviso; malformato → niente', () => {
  it('version.json più nuovo → avviso con la pagina del Monitor', async () => {
    const out = await run(reply({ version: '0.2.0', url: PAGE }), { lastCheck: 9 * DAY });
    expect(out).toEqual({ available: true, version: '0.2.0', url: PAGE });
  });
  it('salta se controllato meno di 24 ore fa', async () => {
    const fetch = reply({ version: '9.0.0' });
    expect(await run(fetch, { lastCheck: 10 * DAY - DAY + 1 })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('nessuna novità → available false', async () => {
    const out = await run(reply({ version: '0.1.0', url: PAGE }));
    expect(out.available).toBe(false);
  });
  it('un url fuori dal dominio (o in http) viene sostituito con la pagina ufficiale', async () => {
    const out = await run(reply({ version: '0.2.0', url: 'https://evil.example/x' }));
    expect(out).toEqual({ available: true, version: '0.2.0', url: PAGE });
    const http = await run(reply({ version: '0.2.0', url: 'http://xtremepc.it/download#xtreme-monitor' }));
    expect(http.url).toBe(PAGE);
    const lookalike = await run(reply({ version: '0.2.0', url: 'https://xtremepc.it.evil.example/' }));
    expect(lookalike.url).toBe(PAGE);
  });
  it('risposta malformata, errore HTTP o di rete → null', async () => {
    expect(await run(reply({ nope: 1 }))).toBeNull();
    expect(await run(reply(null))).toBeNull();
    expect(await run(reply({ version: '0.2' }))).toBeNull();
    expect(await run(reply({ version: '0.2.0' }, false))).toBeNull();
    expect(await run(vi.fn(async () => ({ ok: true, json: async () => { throw new SyntaxError('html'); } })))).toBeNull();
    expect(await run(vi.fn(async () => { throw new Error('offline'); }))).toBeNull();
  });
  it('segnala il controllo riuscito solo dopo una risposta valida', async () => {
    const onChecked = vi.fn();
    await run(vi.fn(async () => { throw new Error('offline'); }), { onChecked });
    await run(reply({ nope: 1 }), { onChecked });
    expect(onChecked).not.toHaveBeenCalled();
    await run(reply({ version: '0.1.0' }), { onChecked });
    expect(onChecked).toHaveBeenCalledTimes(1);
  });
  it('offline: null senza alcuna richiesta e senza segnare il controllo', async () => {
    const fetch = reply({ version: '9.9.9' });
    const onChecked = vi.fn();
    expect(await run(fetch, { offline: true, onChecked })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(onChecked).not.toHaveBeenCalled();
  });
});

describe('createUpdater (avvio e controlli periodici)', () => {
  it('ricorda l\'ultima risposta valida: i controlli successivi nello stesso giorno la ripetono', async () => {
    const { createUpdater } = await import('../../src/main/updates.js');
    let last = 0;
    let t = 10 * DAY;
    const fetch = reply({ version: '0.2.0', url: PAGE });
    const up = createUpdater({ fetch, currentVersion: '0.1.0', getLastCheck: () => last, setLastCheck: (v) => { last = v; }, now: () => t });
    expect(await up.check()).toEqual({ available: true, version: '0.2.0', url: PAGE });
    t += 3600_000;
    expect(await up.check()).toEqual({ available: true, version: '0.2.0', url: PAGE });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(last).toBe(10 * DAY);
  });
});
