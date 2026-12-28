import { describe, it, expect, beforeEach } from 'vitest';
import { fmtBytes, fmtRate, fmtPct, fmtTemp, fmtBytesParts, setFormatLocale } from '../../src/renderer/format.js';
import { createI18n } from '../../src/renderer/i18n.js';
import itDict from '../../src/renderer/locales/it.json';
import enDict from '../../src/renderer/locales/en.json';

const { t } = createI18n({ it: itDict, en: enDict }, 'it');

describe('format', () => {
  beforeEach(() => setFormatLocale('it', t));

  it("fmtBytes(1536, 'it') === '1,5 KB'", () => {
    expect(fmtBytes(1536, 'it')).toBe('1,5 KB');
  });

  it('fmtBytes: inglese con il punto, byte interi, GB senza zeri inutili', () => {
    expect(fmtBytes(1536, 'en')).toBe('1.5 KB');
    expect(fmtBytes(512, 'it')).toBe('512 B');
    expect(fmtBytes(16 * 1024 ** 3, 'it')).toBe('16 GB');
    expect(fmtBytes(9.8 * 1024 ** 3, 'it')).toBe('9,8 GB');
    expect(fmtBytes(310 * 1024, 'it')).toBe('310 KB');
  });

  it('fmtBytesParts separa numero e unità', () => {
    expect(fmtBytesParts(2.4 * 1024 ** 2, 'it')).toEqual({ num: '2,4', unit: 'MB' });
  });

  it('fmtRate aggiunge /s', () => {
    expect(fmtRate(2.4 * 1024 ** 2, 'it')).toBe('2,4 MB/s');
  });

  it('sotto 10 sempre un decimale (la larghezza non salta a ogni secondo)', () => {
    expect(fmtRate(2 * 1024 ** 2, 'it')).toBe('2,0 MB/s');
    expect(fmtBytes(12 * 1024 ** 2, 'it')).toBe('12 MB');
  });

  it('fmtPct arrotonda', () => {
    expect(fmtPct(23.4)).toBe('23%');
    expect(fmtPct(0)).toBe('0%');
  });

  it('fmtTemp(null) === t(\'na\')', () => {
    expect(fmtTemp(null)).toBe(t('na'));
    expect(fmtTemp(57.6)).toBe('58 °C');
  });

  it('null o valori non numerici → t(na) per tutti', () => {
    for (const f of [fmtBytes, fmtRate, fmtPct, fmtTemp]) {
      expect(f(null)).toBe(t('na'));
      expect(f(undefined)).toBe(t('na'));
      expect(f(Number.NaN)).toBe(t('na'));
    }
  });
});
