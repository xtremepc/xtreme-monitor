import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { sanitizeResume, sanitizeFilters, LIMITS } = require('../../src/main/resume.js');
const { createElevator } = require('../../src/main/elevate.js');
const { createStore } = require('../../src/main/store.js');

describe('ripresa dopo «Sblocca tutto»: validazione nel processo principale', () => {
  it('filtri dei Processi: testo, colonna e verso', () => {
    expect(sanitizeFilters('processes', { q: 'chrome', sortKey: 'cpu', sortDir: 'asc' })).toEqual({ q: 'chrome', sortKey: 'cpu', sortDir: 'asc' });
    // Campi di un'altra vista o sconosciuti: scartati
    expect(sanitizeFilters('processes', { q: 'a', scope: 'all', program: 'x', evil: 1 })).toEqual({ q: 'a' });
  });

  it('filtri delle Connessioni: ambito, livello, programma e ordinamento', () => {
    const f = { q: '1e100', scope: 'all', minLevel: 2, program: 'Google Chrome', sortKey: 'country', sortDir: 'desc' };
    expect(sanitizeFilters('connections', f)).toEqual(f);
    expect(sanitizeFilters('connections', { scope: 'tutto', minLevel: 3, sortKey: 'cpu', sortDir: 'up' })).toEqual({});
    expect(sanitizeFilters('connections', { minLevel: '1' })).toEqual({});
    expect(sanitizeFilters('connections', { minLevel: 0 })).toEqual({ minLevel: 0 });
  });

  it('testi troppo lunghi o di tipo sbagliato: scartati', () => {
    expect(sanitizeFilters('processes', { q: 'x'.repeat(LIMITS.q + 1) })).toEqual({});
    expect(sanitizeFilters('processes', { q: 'x'.repeat(LIMITS.q) })).toEqual({ q: 'x'.repeat(LIMITS.q) });
    expect(sanitizeFilters('connections', { program: 'y'.repeat(LIMITS.program + 1) })).toEqual({});
    expect(sanitizeFilters('processes', { q: ['a'] })).toEqual({});
    expect(sanitizeFilters('processes', { q: 'a\u0000b' })).toEqual({}); // caratteri di controllo
    expect(sanitizeFilters('processes', null)).toEqual({});
    expect(sanitizeFilters('processes', [1, 2])).toEqual({});
    // Le viste senza filtri non ne hanno
    expect(sanitizeFilters('overview', { q: 'a' })).toEqual({});
  });

  it('oggetto di ripresa: sezione valida, ora numerica, filtri ripuliti', () => {
    expect(sanitizeResume({ view: 'processes', at: 5, filters: { q: 'a', sortKey: 'boh' } })).toEqual({ view: 'processes', at: 5, filters: { q: 'a' } });
    expect(sanitizeResume({ view: 'connections' })).toEqual({ view: 'connections' });
    expect(sanitizeResume({ view: 'admin', at: 5 })).toBe(null);
    expect(sanitizeResume({ view: 'processes', at: 'ieri' })).toEqual({ view: 'processes' });
    expect(sanitizeResume('processes')).toBe(null);
    expect(sanitizeResume(null)).toBe(null);
    const proto = JSON.parse('{"view":"processes","filters":{"__proto__":{"q":"x"}}}');
    expect(sanitizeResume(proto)).toEqual({ view: 'processes' });
  });

  it('elevate Windows salva i filtri ripuliti; consumeResume li rivalida', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xm-resume-'));
    const store = createStore(path.join(dir, 'prefs.json'));
    const run = async () => ({ ok: true, stdout: 'XM_OK', stderr: '', code: 0, timedOut: false });
    let t = 1000;
    const el = createElevator({ run, platform: 'win32', app: { isPackaged: true, quit() {} }, store, env: {}, execPath: 'C:\\XM\\XM.exe', now: () => t });
    await el.elevate({ view: 'connections', filters: { scope: 'all', minLevel: 1, program: 'AnyDesk', q: 'z'.repeat(500), extra: '!' } });
    expect(store.get().resumeAfterElevate).toEqual({ view: 'connections', at: 1000, filters: { scope: 'all', minLevel: 1, program: 'AnyDesk' } });
    // Qualcuno altera il file delle preferenze: al riavvio i campi non validi spariscono.
    const file = path.join(dir, 'prefs.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    raw.resumeAfterElevate.filters = { scope: '<script>', program: 'ok', sortKey: 'host', sortDir: 'asc', minLevel: 9 };
    fs.writeFileSync(file, JSON.stringify(raw));
    const store2 = createStore(file);
    const el2 = createElevator({ run, platform: 'win32', app: {}, store: store2, now: () => t + 5000 });
    expect(el2.consumeResume()).toEqual({ view: 'connections', at: 1000, filters: { program: 'ok', sortKey: 'host', sortDir: 'asc' } });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('lo store accetta solo oggetti di ripresa validi', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xm-resume-'));
    const store = createStore(path.join(dir, 'prefs.json'));
    expect(store.set({ resumeAfterElevate: { view: 'nope' } }).resumeAfterElevate).toBe(null);
    expect(store.set({ resumeAfterElevate: { view: 'processes', at: 3, filters: { q: 'a', x: 1 } } }).resumeAfterElevate)
      .toEqual({ view: 'processes', at: 3, filters: { q: 'a' } });
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
