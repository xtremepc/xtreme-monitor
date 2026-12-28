import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createI18n, pickLanguage, translateDom } from '../../src/renderer/i18n.js';
import { REASON_CODES, KILL_REASONS, SENSOR_WHY, textKeys, reasonHelp } from '../../src/renderer/texts.js';
import itDict from '../../src/renderer/locales/it.json';
import enDict from '../../src/renderer/locales/en.json';

const dicts = { it: itDict, en: enDict };
const ROOT = path.join(__dirname, '..', '..');
const RENDERER = path.join(ROOT, 'src', 'renderer');

function sourceFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(js|html)$/.test(e.name)) out.push(p);
  }
  return out;
}

describe('createI18n', () => {
  it('traduce in italiano e in inglese', () => {
    expect(createI18n(dicts, 'it').t('nav.overview')).toBe('Panoramica');
    expect(createI18n(dicts, 'en').t('nav.overview')).toBe('Overview');
  });

  it('sostituisce le variabili e lascia i segnaposto senza valore', () => {
    expect(createI18n({ it: { k: 'Ciao {name}' } }, 'it').t('k', { name: 'Mario' })).toBe('Ciao Mario');
    expect(createI18n({ it: { k: 'Ciao {name}' } }, 'it').t('k')).toBe('Ciao {name}');
  });

  it('chiave mancante in italiano → testo inglese, poi la chiave stessa', () => {
    const i18n = createI18n({ it: {}, en: { 'only.en': 'English {x}' } }, 'it');
    expect(i18n.t('only.en', { x: 1 })).toBe('English 1');
    expect(i18n.t('nowhere')).toBe('nowhere');
  });
});

describe('pickLanguage', () => {
  it('preferenza, poi il sistema: it* → it, il resto → en', () => {
    expect(pickLanguage('en', 'it-IT')).toBe('en');
    expect(pickLanguage(null, 'it-IT')).toBe('it');
    expect(pickLanguage(null, 'de-DE')).toBe('en');
    expect(pickLanguage(undefined, undefined)).toBe('en');
  });
});

describe('dizionari', () => {
  it('it.json e en.json hanno esattamente le stesse chiavi', () => {
    expect(Object.keys(itDict).sort()).toEqual(Object.keys(enDict).sort());
  });

  it('nessun testo vuoto e stessi segnaposto in it ed en', () => {
    for (const [k, v] of Object.entries(itDict)) {
      expect(typeof v === 'string' && v.trim(), k).toBeTruthy();
      const vars = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
      expect(vars(enDict[k] || ''), k).toBe(vars(v));
    }
  });

  it('tutte le chiavi usate esistono in it ed en', () => {
    const used = new Set();
    for (const file of sourceFiles(RENDERER)) {
      const src = fs.readFileSync(file, 'utf8');
      for (const m of src.matchAll(/\bt\(\s*'([a-zA-Z0-9_.-]+)'/g)) used.add(m[1]);
      for (const m of src.matchAll(/data-i18n(?:-[a-z]+)?="([a-zA-Z0-9_.-]+)"/g)) used.add(m[1]);
    }
    for (const k of textKeys()) used.add(k);
    expect(used.size).toBeGreaterThan(30);
    const missing = [...used].filter((k) => !(k in itDict) || !(k in enDict));
    expect(missing).toEqual([]);
  });

  it('ogni motivo di rischio di risk.js ha testo e consiglio', () => {
    const risk = fs.readFileSync(path.join(ROOT, 'src', 'main', 'risk.js'), 'utf8');
    const codes = new Set([...risk.matchAll(/code: '([a-z_]+)'/g)].map((m) => m[1]));
    expect(codes.size).toBeGreaterThan(5);
    for (const c of codes) expect(REASON_CODES).toContain(c);
    for (const c of REASON_CODES) {
      expect(itDict[`reason.${c}`], c).toBeTruthy();
      expect(itDict[`reason.${c}.help`], c).toBeTruthy();
    }
  });

  it('esiti della chiusura e motivi dei sensori hanno un testo', () => {
    expect(KILL_REASONS).toEqual(['protected', 'gone', 'changed', 'needs_admin', 'failed', 'cancelled', 'invalid', 'needs_force', 'still_running']);
    expect(SENSOR_WHY).toEqual(['needs_admin', 'needs_pawnio', 'not_exposed', 'helper_unavailable']);
    for (const r of KILL_REASONS) expect(enDict[`kill.${r}`], r).toBeTruthy();
    for (const w of SENSOR_WHY) expect(enDict[`why.${w}`], w).toBeTruthy();
  });
});

describe('consigli dei motivi (M4, M5)', () => {
  for (const lang of ['it', 'en']) {
    const { t } = createI18n(dicts, lang);
    it(`${lang}: listed_ip con programma firmato da un editore fidato -> il problema è il sito, non il programma`, () => {
      const r = { code: 'listed_ip', params: {} };
      const trusted = reasonHelp(t, r, { sign: { status: 'signed', trusted: true, publisher: 'Google LLC' } });
      expect(trusted).toBe(t('reason.listed_ip.help_trusted'));
      expect(trusted).not.toBe(t('reason.listed_ip.help'));
      expect(reasonHelp(t, r, { sign: { status: 'signed', trusted: false } })).toBe(t('reason.listed_ip.help'));
      expect(reasonHelp(t, r, { sign: null })).toBe(t('reason.listed_ip.help'));
      expect(reasonHelp(t, r)).toBe(t('reason.listed_ip.help'));
    });
    it(`${lang}: unsigned_temp_internet dice la cartella giusta (temporanea o Download)`, () => {
      const temp = reasonHelp(t, { code: 'unsigned_temp_internet', params: { folder: 'temp' } });
      const dl = reasonHelp(t, { code: 'unsigned_temp_internet', params: { folder: 'downloads' } });
      expect(temp).toContain(t('folder.place.temp'));
      expect(dl).toContain(t('folder.place.downloads'));
      expect(dl).not.toContain(t('folder.place.temp'));
      expect(temp).not.toMatch(/[{}]/);
      expect(reasonHelp(t, { code: 'unsigned_temp_internet', params: {} })).toBe(temp);
    });
  }
  it('le frasi italiane nominano «cartella temporanea» e «cartella Download»', () => {
    const { t } = createI18n(dicts, 'it');
    expect(reasonHelp(t, { code: 'unsigned_temp_internet', params: { folder: 'temp' } })).toContain('cartella temporanea');
    expect(reasonHelp(t, { code: 'unsigned_temp_internet', params: { folder: 'downloads' } })).toContain('cartella Download');
  });
});

describe('translateDom', () => {
  it('applica testo e attributi', async () => {
    const { JSDOM } = await import('jsdom');
    const { document } = new JSDOM('<p data-i18n="nav.overview"></p><button data-i18n-label="nav.info"></button>').window;
    translateDom(document, createI18n(dicts, 'en').t);
    expect(document.querySelector('p').textContent).toBe('Overview');
    expect(document.querySelector('button').getAttribute('aria-label')).toBe(enDict['nav.info']);
  });
});
