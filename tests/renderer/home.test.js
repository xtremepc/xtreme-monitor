import { describe, it, expect } from 'vitest';
import { homeCountry } from '../../src/renderer/home.js';

describe('homeCountry (Questo PC)', () => {
  it('usa la regione del sistema se c\'è', () => {
    expect(homeCountry({ region: 'IT', languages: ['en-US'], timeZone: 'America/New_York' })).toBe('IT');
  });
  it('poi la regione della lingua', () => {
    expect(homeCountry({ languages: ['it', 'de-CH'], timeZone: 'Europe/Rome' })).toBe('CH');
    expect(homeCountry({ languages: ['pt-BR'] })).toBe('BR');
  });
  it('lingua senza regione → fuso orario', () => {
    expect(homeCountry({ languages: ['it'], timeZone: 'Europe/Rome' })).toBe('IT');
    expect(homeCountry({ languages: ['en'], timeZone: 'Europe/London' })).toBe('GB');
  });
  it('niente di utile → regione probabile della lingua, poi null', () => {
    expect(homeCountry({ languages: ['it'], timeZone: 'Etc/UTC' })).toBe('IT');
    expect(homeCountry({ languages: [], timeZone: '' })).toBe(null);
  });
  it('codici non validi ignorati', () => {
    expect(homeCountry({ region: '419', languages: ['es-419'], timeZone: 'Europe/Madrid' })).toBe('ES');
  });
});
