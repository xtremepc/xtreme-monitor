import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { parseNetstat } = require('../../src/main/conns/netstat.js');

const fx = (n) => fs.readFileSync(new URL(`../fixtures/${n}`, import.meta.url), 'utf8');
const states = (text) => parseNetstat(text).filter((c) => c.proto === 'tcp').map((c) => c.state);

describe('parseNetstat', () => {
  it('stati localizzati normalizzati (it)', () => {
    expect(states(fx('netstat-it.txt'))).toEqual(['listen', 'established', 'time_wait', 'close_wait', 'listen', 'established']);
  });
  it('stati localizzati normalizzati (en)', () => {
    expect(states(fx('netstat-en.txt'))).toEqual(['listen', 'established', 'time_wait', 'close_wait', 'syn_sent', 'listen', 'established']);
  });
  it('stati localizzati normalizzati (de, anche con umlaut rovinata)', () => {
    expect(states(fx('netstat-de.txt'))).toEqual(['listen', 'established', 'time_wait', 'close_wait', 'listen']);
    expect(states(fx('netstat-de.txt').replace('Ö', '�'))[0]).toBe('listen');
  });
  const table = [
    ['fr', 'ÉCOUTE', 'listen'], ['fr', 'ÉTABLIE', 'established'],
    ['es', 'ESCUCHANDO', 'listen'], ['es', 'ESTABLECIDO', 'established'],
    ['pt', 'OUVINDO', 'listen'], ['pt', 'ESTABELECIDA', 'established'],
  ];
  it.each(table)('stati localizzati normalizzati (%s %s)', (_l, word, want) => {
    const t = `  TCP    0.0.0.0:135            0.0.0.0:0              ${word}      10`;
    expect(parseNetstat(t)[0].state).toBe(want);
  });
  it('stato sconosciuto → unknown (con pid corretto)', () => {
    const t = '  TCP    10.0.0.1:1000     10.0.0.2:80     QUALCOSA DI NUOVO     77';
    const [c] = parseNetstat(t);
    expect(c.state).toBe('unknown');
    expect(c.pid).toBe(77);
  });
  it('stati noti ma non in elenco → other', () => {
    const t = '  TCP    10.0.0.1:1000     10.0.0.2:80     FIN_WAIT_2     77';
    expect(parseNetstat(t)[0].state).toBe('other');
  });
  it('IPv6 con zona e parentesi', () => {
    const c = parseNetstat(fx('netstat-en.txt')).find((x) => x.localAddr === 'fe80::1');
    expect(c).toMatchObject({ proto: 'udp', family: 6, localPort: 5353, pid: 2240 });
    const lo = parseNetstat(fx('netstat-en.txt')).find((x) => x.localAddr === '::1');
    expect(lo).toMatchObject({ family: 6, localPort: 49700, remoteAddr: '::1', remotePort: 49701 });
  });
  it('UDP senza remoto → remoteAddr null', () => {
    const udp = parseNetstat(fx('netstat-it.txt')).filter((c) => c.proto === 'udp');
    expect(udp).toHaveLength(3);
    for (const c of udp) expect(c).toMatchObject({ remoteAddr: null, remotePort: null, state: 'other' });
  });
  it('0.0.0.0 / :: / * remoto → null', () => {
    const l = parseNetstat(fx('netstat-en.txt')).filter((c) => c.state === 'listen');
    expect(l).toHaveLength(2);
    for (const c of l) expect(c).toMatchObject({ remoteAddr: null, remotePort: null });
  });
  it('righe di intestazione e vuote ignorate', () => {
    expect(parseNetstat(fx('netstat-de.txt'))).toHaveLength(7);
    expect(parseNetstat('')).toEqual([]);
    expect(parseNetstat(null)).toEqual([]);
  });
  it('campi di una connessione stabilita', () => {
    expect(parseNetstat(fx('netstat-it.txt'))[1]).toEqual({
      proto: 'tcp', family: 4, localAddr: '192.168.1.20', localPort: 50312,
      remoteAddr: '142.250.180.14', remotePort: 443, state: 'established', pid: 8420,
    });
  });
});
