import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createStore } = require('../../src/main/store.js');

let dir, file;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xm-store-'));
  file = path.join(dir, 'prefs.json');
});

describe('store', () => {
  it('default quando il file manca', () => {
    expect(createStore(file).get()).toEqual({
      language: null, lastView: 'overview', resumeAfterElevate: null, lastUpdateCheck: 0,
    });
  });

  it('set unisce e salva su disco', () => {
    createStore(file).set({ lastView: 'processes', language: 'en' });
    const again = createStore(file).get();
    expect(again.lastView).toBe('processes');
    expect(again.language).toBe('en');
  });

  it('scarta i valori di tipo sbagliato', () => {
    const s = createStore(file);
    const p = s.set({ language: 'fr', lastView: 'boh', resumeAfterElevate: 5, lastUpdateCheck: 'x' });
    expect(p).toEqual({ language: null, lastView: 'overview', resumeAfterElevate: null, lastUpdateCheck: 0 });
  });

  it('conserva resumeAfterElevate se è un oggetto', () => {
    const s = createStore(file);
    expect(s.set({ resumeAfterElevate: { view: 'connections' } }).resumeAfterElevate).toEqual({ view: 'connections' });
  });

  it('file corrotto: riparte dai default e conserva una copia .bak', () => {
    fs.writeFileSync(file, '{non json');
    expect(createStore(file).get().lastView).toBe('overview');
    expect(fs.readFileSync(file + '.bak', 'utf8')).toBe('{non json');
  });
});
